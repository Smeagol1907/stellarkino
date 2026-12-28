// StellarKino: Stellar ile ilgili saf yardımcılar.
// Ağ çağrısı yapmaz; bu yüzden Node testleriyle doğrudan sınanır.
import { Buffer } from "node:buffer";
import { p256 } from "@noble/curves/p256";
import {
  Address,
  StrKey,
  hash,
  xdr,
  buildAuthorizationEntryPreimage,
  scValToNative,
} from "@stellar/stellar-sdk";

// secp256r1 grup derecesi (n) ve yarısı: low-S kontrolü için.
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const P256_HALF_N = P256_N >> 1n;

export const USDC_DECIMALS = 7;

// ---------- küçük kodlayıcılar ----------
export function b64urlEncode(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]*$/.test(str)) {
    throw new Error("gecersiz base64url");
  }
  const pad = str.length % 4 === 2 ? "==" : str.length % 4 === 3 ? "=" : "";
  if (str.length % 4 === 1) throw new Error("gecersiz base64url");
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBigInt(b) {
  let n = 0n;
  for (const x of b) n = (n << 8n) | BigInt(x);
  return n;
}

function bigIntTo32(n) {
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  return out;
}

// ---------- WebAuthn imzası: DER -> 64 bayt ham (r||s), low-S ----------
export function derToRawLowS(der) {
  // SEQUENCE { INTEGER r, INTEGER s }
  let i = 0;
  if (der[i++] !== 0x30) throw new Error("DER: SEQUENCE yok");
  let len = der[i++];
  if (len & 0x80) throw new Error("DER: uzun uzunluk beklenmiyor");
  if (len !== der.length - 2) throw new Error("DER: uzunluk tutmuyor");
  const readInt = () => {
    if (der[i++] !== 0x02) throw new Error("DER: INTEGER yok");
    const l = der[i++];
    if (l < 1 || l > 33 || i + l > der.length) throw new Error("DER: INTEGER uzunlugu");
    const v = der.slice(i, i + l);
    i += l;
    return bytesToBigInt(v);
  };
  const r = readInt();
  let s = readInt();
  if (i !== der.length) throw new Error("DER: fazladan bayt");
  if (r <= 0n || r >= P256_N || s <= 0n || s >= P256_N) throw new Error("DER: aralik disi");
  if (s > P256_HALF_N) s = P256_N - s;
  const out = new Uint8Array(64);
  out.set(bigIntTo32(r), 0);
  out.set(bigIntTo32(s), 32);
  return out;
}

// ---------- passkey açık anahtarı ----------
// Tarayıcının getPublicKey() çıktısı SPKI DER'dir; P-256 için son 65 bayt
// sıkıştırılmamış noktadır (0x04 || X || Y).
export function spkiToUncompressed(spki) {
  const PREFIX = [
    0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08,
    0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
  ];
  if (spki.length !== 91) throw new Error("SPKI uzunlugu P-256 degil");
  for (let k = 0; k < PREFIX.length; k++) {
    if (spki[k] !== PREFIX[k]) throw new Error("SPKI P-256 degil");
  }
  return spki.slice(26);
}

// ---------- cüzdan adresi ----------
// Fabrika: salt = sha256(public_key); adres = sha256(ContractId preimage).
export function walletAddressFor(factoryId, publicKey65, networkPassphrase) {
  if (publicKey65.length !== 65 || publicKey65[0] !== 4) throw new Error("acik anahtar 65 bayt olmali");
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: hash(new TextEncoder().encode(networkPassphrase)),
      contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new xdr.ContractIdPreimageFromAddress({
          address: Address.fromString(factoryId).toScAddress(),
          salt: hash(publicKey65),
        }),
      ),
    }),
  );
  return StrKey.encodeContract(hash(preimage.toXDR()));
}

// ---------- tutarlar ----------
// "12.5" -> 125000000n (7 ondalık). Sunucu tarafı tutar kontrolü burada başlar.
export function parseAmount(str, maxWhole) {
  if (typeof str !== "string" || !/^\d{1,9}(\.\d{1,7})?$/.test(str)) throw new Error("tutar bicimi");
  const [w, f = ""] = str.split(".");
  const v = BigInt(w) * 10n ** 7n + BigInt((f + "0000000").slice(0, 7));
  if (v <= 0n) throw new Error("tutar sifirdan buyuk olmali");
  if (v > BigInt(maxWhole) * 10n ** 7n) throw new Error("tutar ust siniri asiyor");
  return v;
}

export function formatAmount(v) {
  const n = BigInt(v);
  const w = n / 10n ** 7n;
  const f = (n % 10n ** 7n).toString().padStart(7, "0").replace(/0+$/, "");
  return f ? `${w}.${f}` : `${w}`;
}

// ---------- yetki girdisi ----------
// Simülasyondan gelen yetki girdilerini sıkı kurallarla denetler.
// Kabul: yalnızca cüzdanın adres kimliği, kök çağrı kasadaki beklenen fonksiyon,
// alt çağrılar yalnızca izinli tokenlarda cüzdandan "transfer".
export function checkAuthEntries(entries, { wallet, vault, fn, tokens }) {
  if (!Array.isArray(entries) || entries.length !== 1) {
    throw new Error("tam olarak bir yetki girdisi bekleniyordu");
  }
  const e = entries[0];
  const cred = e.credentials();
  if (cred.switch().name !== "sorobanCredentialsAddress") {
    throw new Error("yalnizca adres kimligi kabul edilir");
  }
  const who = Address.fromScAddress(cred.address().address()).toString();
  if (who !== wallet) throw new Error("yetki baska bir adres icin");

  const root = e.rootInvocation();
  const call = invocationCall(root);
  if (call.contract !== vault || call.fn !== fn) throw new Error("kok cagri beklenen degil");
  for (const sub of root.subInvocations()) {
    const c = invocationCall(sub);
    if (!tokens.includes(c.contract) || c.fn !== "transfer") throw new Error("izinsiz alt cagri");
    const from = scValToNative(c.args[0]);
    if (from !== wallet) throw new Error("transfer cuzdandan degil");
    if (sub.subInvocations().length) throw new Error("ic ice alt cagri");
  }
  return e;
}

function invocationCall(inv) {
  const f = inv.function();
  if (f.switch().name !== "sorobanAuthorizedFunctionTypeContractFn") {
    throw new Error("sozlesme cagrisi degil");
  }
  const a = f.contractFn();
  return {
    contract: Address.fromScAddress(a.contractAddress()).toString(),
    fn: a.functionName().toString(),
    args: a.args(),
  };
}

// Girdinin imzalanacak özetini (32 bayt) verir.
export function authPayload(entry, validUntil, networkPassphrase) {
  const pre = buildAuthorizationEntryPreimage(entry, validUntil, networkPassphrase);
  return hash(pre.toXDR());
}

// Passkey imzasını kontratın beklediği yapıya çevirip girdiye yerleştirir.
export function attachPasskeySignature(entry, validUntil, { authenticatorData, clientDataJSON, signatureRaw }) {
  const sig = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("authenticator_data"), val: xdr.ScVal.scvBytes(Buffer.from(authenticatorData)) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("client_data_json"), val: xdr.ScVal.scvBytes(Buffer.from(clientDataJSON)) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signature"), val: xdr.ScVal.scvBytes(Buffer.from(signatureRaw)) }),
  ]);
  const copy = xdr.SorobanAuthorizationEntry.fromXDR(entry.toXDR());
  const addr = copy.credentials().address();
  addr.signatureExpirationLedger(validUntil);
  addr.signature(sig);
  return copy;
}

// Sunucu tarafı ek kontrol: clientDataJSON doğru tür, doğru challenge ve izinli köken.
export function checkClientData(clientDataJSON, payload, allowedOrigins) {
  let cd;
  try {
    cd = JSON.parse(new TextDecoder().decode(clientDataJSON));
  } catch {
    throw new Error("clientDataJSON okunamadi");
  }
  if (cd.type !== "webauthn.get") throw new Error("yanlis WebAuthn turu");
  if (cd.challenge !== b64urlEncode(payload)) throw new Error("challenge eslesmiyor");
  if (!allowedOrigins.includes(cd.origin)) throw new Error("izinsiz koken");
  if (cd.crossOrigin === true) throw new Error("capraz koken imza");
}

export async function checkAuthenticatorData(authenticatorData, rpId) {
  if (authenticatorData.length < 37) throw new Error("authenticatorData kisa");
  const want = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rpId)));
  for (let i = 0; i < 32; i++) {
    if (authenticatorData[i] !== want[i]) throw new Error("rpId eslesmiyor");
  }
  if ((authenticatorData[32] & 0x01) === 0) throw new Error("kullanici varligi yok");
}

// Passkey imzasını sunucuda doğrular (odaya girişte; işlemlerde bunu kontrat yapar).
export async function verifyPasskey(publicKey65, authenticatorData, clientDataJSON, raw64) {
  const cd = new Uint8Array(await crypto.subtle.digest("SHA-256", clientDataJSON));
  const msg = new Uint8Array(authenticatorData.length + 32);
  msg.set(authenticatorData, 0);
  msg.set(cd, authenticatorData.length);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", msg));
  return p256.verify(raw64, digest, publicKey65);
}

// ---------- ledger anahtarları (toplu okuma için) ----------
export function contractDataKey(contractId, keyScVal, durability = "persistent") {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(contractId).toScAddress(),
      key: keyScVal,
      durability:
        durability === "persistent"
          ? xdr.ContractDataDurability.persistent()
          : xdr.ContractDataDurability.temporary(),
    }),
  );
}

export function instanceKey(contractId) {
  return contractDataKey(contractId, xdr.ScVal.scvLedgerKeyContractInstance(), "persistent");
}

export const keys = {
  room: (vault, id) =>
    contractDataKey(vault, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Room"), xdr.ScVal.scvU64(new xdr.Uint64(BigInt(id)))])),
  ticket: (vault, id, wallet) =>
    contractDataKey(
      vault,
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("Ticket"),
        xdr.ScVal.scvU64(new xdr.Uint64(BigInt(id))),
        Address.fromString(wallet).toScVal(),
      ]),
    ),
  balance: (sac, owner) =>
    contractDataKey(sac, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Balance"), Address.fromString(owner).toScVal()])),
};

// Kasanın instance deposundan NextRoomId'yi okur.
export function nextRoomIdFromInstance(entryData) {
  const inst = entryData.contractData().val().instance();
  const st = inst.storage() || [];
  for (const kv of st) {
    const k = kv.key();
    if (k.switch().name === "scvVec") {
      const v = k.vec();
      if (v.length === 1 && v[0].switch().name === "scvSymbol" && v[0].sym().toString() === "NextRoomId") {
        return Number(scValToNative(kv.val()));
      }
    }
  }
  return 1;
}
