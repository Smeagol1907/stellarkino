// Rust testinin okuyacağı uyumluluk örneğini üretir:
// JS tarafındaki adres hesabı, özet, DER -> ham imza dönüşümü ve imza yapısı
// kontrattaki gerçek doğrulamadan geçmeli.
// Çalıştırma: node test/vector-uret.mjs > ../contracts/passkey_wallet/tests/js_vector.json
import { createHash, generateKeyPairSync, sign, randomBytes } from "node:crypto";
import { Address, Networks, StrKey, xdr } from "@stellar/stellar-sdk";
import {
  attachPasskeySignature,
  authPayload,
  b64urlEncode,
  derToRawLowS,
  spkiToUncompressed,
  walletAddressFor,
} from "../src/stellar.js";

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const sha = (b) => createHash("sha256").update(b).digest();

const passphrase = Networks.TESTNET;
const factory = StrKey.encodeContract(randomBytes(32));
const ping = StrKey.encodeContract(randomBytes(32));
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pk = spkiToUncompressed(new Uint8Array(publicKey.export({ type: "spki", format: "der" })));
const wallet = walletAddressFor(factory, pk, passphrase);

const entry = new xdr.SorobanAuthorizationEntry({
  credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
    new xdr.SorobanAddressCredentials({
      address: Address.fromString(wallet).toScAddress(),
      nonce: new xdr.Int64(987654321),
      signatureExpirationLedger: 0,
      signature: xdr.ScVal.scvVoid(),
    }),
  ),
  rootInvocation: new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(ping).toScAddress(),
        functionName: "ping",
        args: [Address.fromString(wallet).toScVal()],
      }),
    ),
    subInvocations: [],
  }),
});

const validUntil = 1000;
const payload = authPayload(entry, validUntil, passphrase);
const authenticatorData = Buffer.concat([sha("localhost"), Buffer.from([0x05, 0, 0, 0, 3])]);
const clientDataJSON = Buffer.from(
  JSON.stringify({ type: "webauthn.get", challenge: b64urlEncode(payload), origin: "http://localhost:8787", crossOrigin: false }),
);

// Bilerek yüksek-S bir DER imza bulana kadar imzala: dönüşüm yolunu da sınar.
let der, highS = false;
for (let i = 0; i < 64; i++) {
  der = sign("sha256", Buffer.concat([authenticatorData, sha(clientDataJSON)]), privateKey);
  const sLen = der[5 + der[3]];
  const s = BigInt("0x" + der.subarray(6 + der[3], 6 + der[3] + sLen).toString("hex"));
  if (s > N >> 1n) { highS = true; break; }
}
const signed = attachPasskeySignature(entry, validUntil, {
  authenticatorData,
  clientDataJSON,
  signatureRaw: derToRawLowS(new Uint8Array(der)),
});

process.stdout.write(
  JSON.stringify(
    {
      passphrase,
      factory,
      ping,
      wallet,
      public_key_hex: Buffer.from(pk).toString("hex"),
      valid_until: validUntil,
      der_was_high_s: highS,
      entry_xdr: signed.toXDR("base64"),
    },
    null,
    2,
  ) + "\n",
);
