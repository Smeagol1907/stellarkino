import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign, verify, randomBytes } from "node:crypto";
import { Address, Keypair, Networks, StrKey, xdr } from "@stellar/stellar-sdk";
import * as S from "../src/stellar.js";

const PASS = Networks.TESTNET;
const C = () => StrKey.encodeContract(randomBytes(32));
const sha = (b) => createHash("sha256").update(b).digest();

test("base64url gidip gelir", () => {
  for (let n = 0; n < 50; n++) {
    const b = new Uint8Array(randomBytes(n));
    assert.deepEqual(S.b64urlDecode(S.b64urlEncode(b)), b);
    assert.equal(S.b64urlEncode(b), Buffer.from(b).toString("base64url"));
  }
  assert.throws(() => S.b64urlDecode("ab+c"));
});

test("DER imza ham low-S bicime dogru cevrilir ve hala dogrulanir", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const half = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n >> 1n;
  for (let i = 0; i < 40; i++) {
    const msg = randomBytes(40);
    const der = sign("sha256", msg, privateKey);
    const raw = S.derToRawLowS(new Uint8Array(der));
    assert.equal(raw.length, 64);
    const s = BigInt("0x" + Buffer.from(raw.slice(32)).toString("hex"));
    assert.ok(s <= half, "s dusuk yarida olmali");
    assert.ok(verify("sha256", msg, { key: publicKey, dsaEncoding: "ieee-p1363" }, raw));
  }
  assert.throws(() => S.derToRawLowS(new Uint8Array([0x31, 0])));
});

test("SPKI'den 65 baytlik anahtar cikar", () => {
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = new Uint8Array(publicKey.export({ type: "spki", format: "der" }));
  const pk = S.spkiToUncompressed(spki);
  assert.equal(pk.length, 65);
  assert.equal(pk[0], 4);
  const { publicKey: k2 } = generateKeyPairSync("ec", { namedCurve: "secp256k1" });
  assert.throws(() => S.spkiToUncompressed(new Uint8Array(k2.export({ type: "spki", format: "der" }))));
});

test("cuzdan adresi anahtara gore sabit ve farkli", () => {
  const f = C();
  const a = new Uint8Array(65); a[0] = 4; a[1] = 1;
  const b = new Uint8Array(65); b[0] = 4; b[1] = 2;
  assert.equal(S.walletAddressFor(f, a, PASS), S.walletAddressFor(f, a, PASS));
  assert.notEqual(S.walletAddressFor(f, a, PASS), S.walletAddressFor(f, b, PASS));
  assert.notEqual(S.walletAddressFor(f, a, PASS), S.walletAddressFor(f, a, Networks.PUBLIC));
  assert.throws(() => S.walletAddressFor(f, new Uint8Array(64), PASS));
});

test("tutar okuma sunucuda siki", () => {
  assert.equal(S.parseAmount("12.5", 100), 125000000n);
  assert.equal(S.parseAmount("0.0000001", 100), 1n);
  for (const bad of ["0", "-1", "1e3", "1.12345678", "", " 1", "101", "abc", "1,5"]) {
    assert.throws(() => S.parseAmount(bad, 100), bad);
  }
  assert.equal(S.formatAmount(125000000n), "12.5");
  assert.equal(S.formatAmount(10000000n), "1");
});

function inv(contract, fn, args, subs = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: fn, args }),
    ),
    subInvocations: subs,
  });
}
function entryFor(addr, root) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(addr).toScAddress(),
        nonce: new xdr.Int64(1),
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: root,
  });
}

test("yetki girdisi denetimi: dogru olani kabul eder, digerlerini reddeder", () => {
  const wallet = C(), vault = C(), usdc = C(), other = C();
  const w = Address.fromString(wallet).toScVal();
  const transfer = (tok, from) =>
    inv(tok, "transfer", [Address.fromString(from).toScVal(), Address.fromString(vault).toScVal(), xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: new xdr.Int64(0), lo: new xdr.Uint64(5) }))]);
  const opts = { wallet, vault, fn: "buy_ticket", tokens: [usdc] };

  const good = entryFor(wallet, inv(vault, "buy_ticket", [w], [transfer(usdc, wallet)]));
  assert.ok(S.checkAuthEntries([good], opts));

  const src = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: inv(vault, "buy_ticket", [w]),
  });
  assert.throws(() => S.checkAuthEntries([src], opts), /adres kimligi/);
  assert.throws(() => S.checkAuthEntries([entryFor(other, inv(vault, "buy_ticket", [w]))], opts), /baska bir adres/);
  assert.throws(() => S.checkAuthEntries([entryFor(wallet, inv(vault, "refund", [w]))], opts), /kok cagri/);
  assert.throws(() => S.checkAuthEntries([entryFor(wallet, inv(other, "buy_ticket", [w]))], opts), /kok cagri/);
  assert.throws(() => S.checkAuthEntries([entryFor(wallet, inv(vault, "buy_ticket", [w], [transfer(other, wallet)]))], opts), /izinsiz alt/);
  assert.throws(() => S.checkAuthEntries([entryFor(wallet, inv(vault, "buy_ticket", [w], [transfer(usdc, other)]))], opts), /cuzdandan degil/);
  assert.throws(() => S.checkAuthEntries([entryFor(wallet, inv(vault, "buy_ticket", [w], [inv(usdc, "approve", [w])]))], opts), /izinsiz alt/);
  assert.throws(() => S.checkAuthEntries([good, good], opts), /tam olarak bir/);
  assert.throws(() => S.checkAuthEntries([], opts), /tam olarak bir/);
});

test("imza ozeti son gecerlilik ve aga baglidir", () => {
  const e = entryFor(C(), inv(C(), "ping", []));
  const a = S.authPayload(e, 100, PASS);
  assert.equal(a.length, 32);
  assert.notDeepEqual(a, S.authPayload(e, 101, PASS));
  assert.notDeepEqual(a, S.authPayload(e, 100, Networks.PUBLIC));
});

test("imza girdiye kontratin bekledigi sirali yapida eklenir", () => {
  const e = entryFor(C(), inv(C(), "ping", []));
  const s = S.attachPasskeySignature(e, 77, {
    authenticatorData: new Uint8Array(37),
    clientDataJSON: new Uint8Array([123, 125]),
    signatureRaw: new Uint8Array(64),
  });
  const cred = s.credentials().address();
  assert.equal(cred.signatureExpirationLedger(), 77);
  const keys = cred.signature().map().map((kv) => kv.key().sym().toString());
  assert.deepEqual(keys, ["authenticator_data", "client_data_json", "signature"]);
  // asıl girdi değişmemeli
  assert.equal(e.credentials().address().signature().switch().name, "scvVoid");
});

test("clientDataJSON ve authenticatorData sunucu kontrolleri", async () => {
  const payload = new Uint8Array(randomBytes(32));
  const ok = (o) => new TextEncoder().encode(JSON.stringify(o));
  const good = { type: "webauthn.get", challenge: S.b64urlEncode(payload), origin: "https://kino.example", crossOrigin: false };
  S.checkClientData(ok(good), payload, ["https://kino.example"]);
  assert.throws(() => S.checkClientData(ok({ ...good, origin: "https://kotu.example" }), payload, ["https://kino.example"]), /koken/);
  assert.throws(() => S.checkClientData(ok({ ...good, type: "webauthn.create" }), payload, ["https://kino.example"]), /turu/);
  assert.throws(() => S.checkClientData(ok({ ...good, challenge: "x" }), payload, ["https://kino.example"]), /challenge/);
  assert.throws(() => S.checkClientData(ok({ ...good, crossOrigin: true }), payload, ["https://kino.example"]), /capraz/);

  const ad = Buffer.concat([sha("kino.example"), Buffer.from([5, 0, 0, 0, 1])]);
  await S.checkAuthenticatorData(new Uint8Array(ad), "kino.example");
  await assert.rejects(S.checkAuthenticatorData(new Uint8Array(ad), "kotu.example"), /rpId/);
  const noUp = Buffer.from(ad); noUp[32] = 4;
  await assert.rejects(S.checkAuthenticatorData(new Uint8Array(noUp), "kino.example"), /varligi/);
});

test("ledger anahtarlari kontrat depolama bicimiyle ayni", () => {
  const vault = C(), wallet = C();
  const k = S.keys.ticket(vault, 3, wallet).contractData().key();
  const v = k.vec();
  assert.equal(v[0].sym().toString(), "Ticket");
  assert.equal(v[1].u64().toString(), "3");
  assert.equal(Address.fromScVal(v[2]).toString(), wallet);
  assert.equal(S.keys.balance(C(), wallet).contractData().key().vec()[0].sym().toString(), "Balance");
});
