// Günlük kotalar, IPv6 ve izleme odasının bağlantı sınırı.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ipAnahtari, kotayla } from "../src/sayac.js";
import { Salon } from "../src/salon.js";
import worker from "../src/worker.js";
import { sahteSayac } from "./sahte-do.mjs";

const hata = () => Object.assign(new Error("sinir"), { sinir: true });

test("ayni anda gelen 50 istekten yalnizca sinir kadari gecer", async () => {
  const env = { SAYAC: sahteSayac() };
  let is = 0;
  const r = await Promise.allSettled(Array.from({ length: 50 }, () => kotayla(env, [{ ad: "a", limit: 10, hata }], async () => ++is)));
  assert.equal(is, 10);
  assert.equal(r.filter((x) => x.reason?.sinir).length, 40);
});

test("basarisiz is hakki geri verir, aga giden is vermez", async () => {
  const env = { SAYAC: sahteSayac() };
  const gun = new Date().toISOString().slice(0, 10);
  const k = [{ ad: "a", limit: 5, hata }, { ad: "b", limit: 1, hata }];
  await assert.rejects(kotayla(env, k, async () => { throw new Error("simulasyon"); }));
  assert.equal(env.SAYAC.get(`a:${gun}`).o.n, 0);
  await assert.rejects(kotayla(env, k, async () => { throw Object.assign(new Error("agda"), { gonderildi: true }); }));
  assert.equal(env.SAYAC.get(`a:${gun}`).o.n, 1);
  await assert.rejects(kotayla(env, k, async () => 1), (e) => e.sinir); // b doldu
  assert.equal(env.SAYAC.get(`a:${gun}`).o.n, 1); // a'dan alinan geri verildi
});

test("IPv6 sinirlari /64 agina uygulanir", () => {
  assert.equal(ipAnahtari("203.0.113.7"), "203.0.113.7");
  assert.equal(ipAnahtari("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(ipAnahtari("2001:db8:1:2:aaaa::1"), "2001:db8:1:2::/64");
  assert.equal(ipAnahtari("2001:0db8:0001:0002:ffff:ffff:ffff:ffff"), "2001:db8:1:2::/64");
  assert.equal(ipAnahtari("2001:db8::1"), "2001:db8:0:0::/64");
  assert.notEqual(ipAnahtari("2001:db8:1:3::1"), ipAnahtari("2001:db8:1:2::1"));
});

test("oda numarasi degistirilerek hiz siniri asilamaz", async () => {
  const keys = new Set();
  const env = { LIMITER: { limit: async ({ key }) => (keys.add(key), { success: false }) }, ASSETS: {} };
  for (const n of [1, 2, 3])
    await worker.fetch(new Request(`https://kino.example/api/oda/${n}/ws`, { headers: { "cf-connecting-ip": `2001:db8:1:2::${n}` } }), env);
  assert.equal(keys.size, 1);
});

test("boyu soylenmeyen dev govde sinirda kesilir", async () => {
  let okunan = 0;
  const body = new ReadableStream({ pull(c) { okunan++; c.enqueue(new Uint8Array(8192)); } });
  const r = await worker.fetch(
    new Request("https://kino.example/api/prepare", { method: "POST", duplex: "half", body, headers: { origin: "https://kino.example", "content-type": "application/json" } }),
    { ASSETS: {} },
  );
  assert.equal(r.status, 413);
  assert.ok(okunan < 8, String(okunan));
});

test("biletsiz baglantilar odayi dolduramaz", async () => {
  const sockets = [];
  const soket = (a) => {
    const s = { a, kapali: 0, deserializeAttachment: () => s.a, serializeAttachment: (x) => (s.a = x), close: (k) => (s.kapali = k), send() {} };
    return s;
  };
  const gercekResponse = globalThis.Response;
  globalThis.WebSocketPair = class { constructor() { this[0] = {}; this[1] = soket(null); } };
  globalThis.Response = class { constructor(b, i) { this.status = i.status; } };
  try {
    const ctx = { blockConcurrencyWhile: (f) => f(), storage: { get: async () => new Map() }, getWebSockets: () => sockets.filter((s) => !s.kapali), acceptWebSocket: (s) => sockets.push(s) };
    const salon = new Salon(ctx, {});
    for (let i = 0; i < 40; i++) sockets.push(soket({ role: "viewer", wallet: "W" + i }));
    for (let i = 0; i < 300; i++) assert.equal((await salon.fetch(new Request("https://salon/ws", { headers: { "x-oda": "1" } }))).status, 101);
    assert.equal(sockets.filter((s) => s.a.role === "viewer" && !s.kapali).length, 40);
    assert.ok(sockets.filter((s) => s.a.role === "pending" && !s.kapali).length <= 60);
  } finally {
    globalThis.Response = gercekResponse;
    delete globalThis.WebSocketPair;
  }
});
