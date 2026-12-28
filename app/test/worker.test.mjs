import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { _test, simulationMessage } from "../src/worker.js";

const env = {
  RPC_URL: "https://rpc.invalid",
  NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  VAULT_ID: "CB6K3KUQUFDT45Q3Z2C23KI5XWYEDKJQKUD7Q7OBIFUUO7Y2NL2YW5PB",
  FACTORY_ID: "CB6K3KUQUFDT45Q3Z2C23KI5XWYEDKJQKUD7Q7OBIFUUO7Y2NL2YW5PB",
  USDC_SAC: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  EURC_SAC: "CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ",
  HMAC_KEY: "x".repeat(48),
  ASSETS: { fetch: async () => new Response("<html></html>", { headers: { "content-type": "text/html" } }) },
  WALLETS: { get: async () => null, put: async () => {} },
};

const req = (path, init = {}) => new Request("https://kino.example" + path, init);

test("sayfa guvenlik basliklariyla gelir", async () => {
  const r = await worker.fetch(req("/"), env);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.match(r.headers.get("content-security-policy"), /script-src 'self'/);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.match(r.headers.get("strict-transport-security"), /max-age=/);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
});

test("yapilandirma okunur ve gizli bilgi icermez", async () => {
  const r = await worker.fetch(req("/api/config"), { ...env, SPONSOR_SECRET: "SXXX" });
  const j = await r.json();
  assert.equal(j.vault, env.VAULT_ID);
  assert.ok(!JSON.stringify(j).includes("SXXX"));
  assert.ok(!JSON.stringify(j).includes(env.HMAC_KEY));
});

test("baska kokenden POST reddedilir (CSRF)", async () => {
  const r = await worker.fetch(
    req("/api/prepare", { method: "POST", headers: { origin: "https://kotu.example", "content-type": "application/json" }, body: "{}" }),
    env,
  );
  assert.equal(r.status, 403);
});

test("JSON olmayan POST reddedilir", async () => {
  const r = await worker.fetch(
    req("/api/prepare", { method: "POST", headers: { origin: "https://kino.example", "content-type": "text/plain" }, body: "{}" }),
    env,
  );
  assert.equal(r.status, 415);
});

test("cok buyuk istek reddedilir", async () => {
  const r = await worker.fetch(
    req("/api/prepare", {
      method: "POST",
      headers: { origin: "https://kino.example", "content-type": "application/json" },
      body: JSON.stringify({ x: "a".repeat(20000) }),
    }),
    env,
  );
  assert.equal(r.status, 413);
});

test("hiz siniri asilinca 429", async () => {
  const r = await worker.fetch(req("/api/config"), { ...env, LIMITER: { limit: async () => ({ success: false }) } });
  assert.equal(r.status, 429);
});

test("bilinmeyen yol 404, desteklenmeyen yontem 405", async () => {
  assert.equal((await worker.fetch(req("/api/yok"), env)).status, 404);
  assert.equal((await worker.fetch(req("/api/config", { method: "DELETE" }), env)).status, 405);
});

test("gecersiz cuzdan ve islem sunucuda reddedilir", async () => {
  const post = (body) =>
    worker.fetch(
      req("/api/prepare", { method: "POST", headers: { origin: "https://kino.example", "content-type": "application/json" }, body: JSON.stringify(body) }),
      env,
    );
  assert.equal((await post({ wallet: "GABC", action: "buy_ticket", params: { roomId: 1 } })).status, 400);
  const w = env.VAULT_ID;
  assert.equal((await post({ wallet: w, action: "set_admin", params: {} })).status, 400);
  assert.equal((await post({ wallet: w, action: "buy_ticket", params: { roomId: -1 } })).status, 400);
  assert.equal((await post({ wallet: w, action: "tip", params: { roomId: 1, token: "USDC", amount: "500" } })).status, 400);
  assert.equal((await post({ wallet: w, action: "tip", params: { roomId: 1, token: "XLM", amount: "1" } })).status, 400);
  assert.equal((await post({ wallet: w, action: "create_room", params: { token: "USDC", price: "5", startsAt: 1 } })).status, 400);
});

test("islem jetonu degistirilemez ve suresi dolar", async () => {
  const t = await _test.seal(env, { kind: "islem", a: 1, exp: Math.floor(Date.now() / 1000) + 60 });
  assert.equal((await _test.unseal(env, t, "islem")).a, 1);
  const [d, m] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ a: 2, exp: 9e9 })).toString("base64url") + "." + m;
  await assert.rejects(_test.unseal(env, forged, "islem"));
  await assert.rejects(_test.unseal({ ...env, HMAC_KEY: "y".repeat(48) }, t, "islem"));
  await assert.rejects(_test.unseal(env, t, "oda")); // baska amacla kullanilamaz
  const old = await _test.seal(env, { kind: "islem", a: 1, exp: 1 });
  await assert.rejects(_test.unseal(env, old, "islem"));
});

test("film adi temizlenir", () => {
  assert.equal(_test.cleanTitle("  Yıldızlararası‮\u0000 "), "Yıldızlararası");
  assert.equal(_test.cleanTitle("x".repeat(200)).length, 80);
  assert.equal(_test.cleanTitle(42), "");
});

test("kontrat hatalari Turkce mesaja cevrilir", () => {
  assert.equal(simulationMessage("HostError: Error(Contract, #9)"), "Oda dolu.");
  assert.equal(simulationMessage("HostError: Error(Contract, #10)"), "Bu odaya zaten biletiniz var.");
  const sac = 'HostError: Error(Contract, #10)\n\nEvent log (newest first):\n 0: topics:[error, Error(Contract, #10)], data:["';
  assert.equal(simulationMessage(sac + 'balance is not sufficient to spend", 0]'), "Bakiyeniz yetmiyor.");
  assert.equal(simulationMessage(sac + 'resulting balance is not within the allowed range", 0]'), "Bakiyeniz yetmiyor.");
  assert.equal(simulationMessage("HostError: Error(Contract, #13)"), "Gösterim henüz başlamadı.");
  assert.match(simulationMessage('HostError: Error(Contract, #13)\n 0: data:["trustline entry is missing for account", G]'), /para birimini/);
  assert.equal(simulationMessage("bilinmeyen"), "İşlem şu an yapılamıyor.");
});
