// Sahte bir Stellar RPC ile cüzdan kurma, yarım kalan kaydı girişte tamamlama ve ücret sınırı.
import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import http from "node:http";
import { Keypair, SorobanDataBuilder, xdr } from "@stellar/stellar-sdk";
import worker from "../src/worker.js";
import { sahteSayac } from "./sahte-do.mjs";

// 28 Aralık 2026'da testnet'in cüzdan kurma simülasyonundan alındı (2,91 XLM).
const TX_DATA =
  "AAAAAQAAAAEAAAABAAAAAgAAAAYAAAABaoK0ecgnI4GddLdBX2MmhIjRssH4jEP0QQsAXJRjzwMAAAAUAAAAAQAAAAfjBAHxs3eOreCSckcU6u1wpYaVbIdUNYIlujBpLSiM/wAAAAIAAAAGAAAAAT2cLXw4EELRC1RcKfRcWIejl3sF0DdQ93yUL3s8iXf8AAAAFAAAAAEAAAAHqGG7CNuU3BxIgNRSdKi43BR6kgXJltmTEut4R5FYk3EAKE1NAAAa5AAAG7wAAAAAAbvwTg==";
const sponsor = Keypair.random();
let fee = "29093966";
let sent = 0;
let busyTimes = 0; // ağ bu kadar kez "sonra dene" der
let simError = null;
let walletExists = false;
let envelope;
const txData = () => new SorobanDataBuilder(TX_DATA).setResourceFee(fee).build().toXDR("base64");

function answer(method, params) {
  if (method === "getLedgerEntries") {
    const key = xdr.LedgerKey.fromXDR(params.keys[0], "base64");
    if (key.switch().name !== "account") {
      if (!walletExists) return { entries: [], latestLedger: 100 };
      const data = xdr.LedgerEntryData.contractData(new xdr.ContractDataEntry({
        ext: new xdr.ExtensionPoint(0), contract: key.contractData().contract(), key: key.contractData().key(),
        durability: key.contractData().durability(), val: xdr.ScVal.scvVoid(),
      }));
      return { entries: [{ key: params.keys[0], xdr: data.toXDR("base64"), lastModifiedLedgerSeq: 1 }], latestLedger: 100 };
    }
    const acc = new xdr.AccountEntry({
      accountId: sponsor.xdrAccountId(), balance: xdr.Int64.fromString("100000000000"), seqNum: xdr.Int64.fromString("5"),
      numSubEntries: 0, inflationDest: null, flags: 0, homeDomain: "", thresholds: Buffer.from([1, 0, 0, 0]), signers: [],
      ext: new xdr.AccountEntryExt(0),
    });
    return { entries: [{ key: params.keys[0], xdr: xdr.LedgerEntryData.account(acc).toXDR("base64"), lastModifiedLedgerSeq: 1 }], latestLedger: 100 };
  }
  if (method === "simulateTransaction" && simError) return { latestLedger: 100, error: simError, events: [] };
  if (method === "simulateTransaction")
    return { latestLedger: 100, minResourceFee: fee, transactionData: txData(), events: [], results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXDR("base64") }] };
  if (method === "sendTransaction") {
    if (busyTimes-- > 0) return { status: "TRY_AGAIN_LATER", hash: "cd".repeat(32), latestLedger: 100, latestLedgerCloseTime: "1" };
    sent++;
    envelope = params.transaction;
    return { status: "PENDING", hash: "ab".repeat(32), latestLedger: 100, latestLedgerCloseTime: "1" };
  }
  if (method === "getTransaction") {
    const result = new xdr.TransactionResult({
      feeCharged: xdr.Int64.fromString("1"), result: xdr.TransactionResultResult.txSuccess([]), ext: new xdr.TransactionResultExt(0),
    });
    const meta = new xdr.TransactionMeta(3, new xdr.TransactionMetaV3({
      ext: new xdr.ExtensionPoint(0), txChangesBefore: [], operations: [], txChangesAfter: [], sorobanMeta: null,
    }));
    return {
      status: "SUCCESS", latestLedger: 101, ledger: 101, createdAt: "1", applicationOrder: 1, feeBump: false,
      envelopeXdr: envelope, resultXdr: result.toXDR("base64"), resultMetaXdr: meta.toXDR("base64"),
    };
  }
  throw new Error(method);
}

const srv = http.createServer((q, r) => {
  let b = "";
  q.on("data", (d) => (b += d)).on("end", () => {
    const j = JSON.parse(b);
    r.setHeader("content-type", "application/json");
    r.end(JSON.stringify({ jsonrpc: "2.0", id: j.id, result: answer(j.method, j.params) }));
  });
});
await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
test.after(() => srv.close());

const store = new Map();
const gun = new Date().toISOString().slice(0, 10);
const SAYAC = sahteSayac();
const sayi = (ad) => SAYAC.objeler.get(ad)?.o.n;
const env = {
  RPC_URL: `http://localhost:${srv.address().port}`,
  NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  VAULT_ID: "CB6K3KUQUFDT45Q3Z2C23KI5XWYEDKJQKUD7Q7OBIFUUO7Y2NL2YW5PB",
  FACTORY_ID: "CBVIFNDZZATSHAM5OS3UCX3DE2CIRUNSYH4IYQ7UIEFQAXEUMPHQGRQ6",
  USDC_SAC: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  EURC_SAC: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ",
  HMAC_KEY: "x".repeat(48),
  SPONSOR_SECRET: sponsor.secret(),
  SAYAC,
  WALLETS: { get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v) },
};
const point = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "der" }).subarray(26);
const cred = randomBytes(32).toString("base64url");
const register = () =>
  worker.fetch(
    new Request("https://kino.example/api/wallet/register", {
      method: "POST",
      headers: { origin: "https://kino.example", "content-type": "application/json", "x-lang": "tr" },
      body: JSON.stringify({ credentialId: cred, publicKey: point.toString("base64url") }),
    }),
    env,
  );

test("ucret 10 XLM sinirini asinca islem gonderilmez", async () => {
  fee = "100000001";
  const r = await register();
  assert.equal(r.status, 400);
  assert.equal((await r.json()).error, "İşlem ücreti beklenenden yüksek çıktı.");
  assert.equal(sent, 0);
});

test("yarida kalan kayit, giris yapinca tamamlanir (testnet ucretiyle)", async () => {
  fee = "29093966";
  const r = await worker.fetch(new Request(`https://kino.example/api/wallet?cred=${cred}`), env);
  const j = await r.json();
  assert.equal(r.status, 200, j.error);
  assert.match(j.address, /^C[A-Z2-7]{55}$/);
  assert.equal(sent, 1);
});

test("cuzdan testnet ucretiyle kurulur", async () => {
  const r = await register();
  assert.equal(r.status, 200);
  assert.equal(sent, 2);
});

test("ayni anda baska islem varsa bekleyip yeniden dener", async () => {
  busyTimes = 2;
  const r = await register();
  assert.equal(r.status, 200);
  assert.equal(sent, 3);
  busyTimes = 0;
});

test("bir baglantidan gunde en fazla 20 cuzdan kurulur", async () => {
  assert.equal(sayi(`yeni:yerel:${gun}`), 3); // ücreti ödenmeyen ilk deneme sayılmadı
  SAYAC.objeler.get(`yeni:yerel:${gun}`).o.n = 20;
  assert.equal((await register()).status, 429);
  assert.equal(sent, 3);
  walletExists = true; // kurulu cuzdan sinirdan etkilenmez
  assert.equal((await register()).status, 200);
});

const faucet = (wallet) =>
  worker.fetch(
    new Request("https://kino.example/api/faucet", {
      method: "POST",
      headers: { origin: "https://kino.example", "content-type": "application/json", "x-lang": "tr" },
      body: JSON.stringify({ wallet }),
    }),
    env,
  );

test("deneme USDC'si: kasa bossa dogru mesaj, sonra bir kez verilir", async () => {
  simError = 'HostError: Error(Contract, #10) data:["balance is not sufficient to spend"]';
  const empty = await faucet(env.VAULT_ID);
  assert.equal(empty.status, 503);
  assert.match((await empty.json()).error, /şu an bitti/);
  simError = null;
  assert.equal((await faucet(env.VAULT_ID)).status, 200); // bos kasa hakki yakmaz
  assert.match((await (await faucet(env.VAULT_ID)).json()).error, /zaten aldı/);
  assert.equal((await faucet(env.FACTORY_ID)).status, 200); // ayni internetten ikinci kisi alabilir
  SAYAC.objeler.get(`musluk-ip:yerel:${gun}`).o.n = 10;
  assert.match((await (await faucet(env.USDC_SAC)).json()).error, /hakkı doldu/);
});

test("ayni anda gelen istekler deneme USDC'sini iki kez alamaz (yaris durumu)", async () => {
  SAYAC.objeler.get(`musluk-ip:yerel:${gun}`).o.n = 0;
  const once = sent;
  const r = await Promise.all(Array.from({ length: 12 }, () => faucet(env.EURC_SAC)));
  assert.equal(r.filter((x) => x.status === 200).length, 1);
  assert.equal(r.filter((x) => x.status === 429).length, 11);
  assert.equal(sent - once, 1);
});
