// Dil dosyalarının eksiksiz olduğunu ve sunucu mesajlarının çevrildiğini sınar.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { translate, pickLang, LANGS } from "../src/messages.js";
import { simulationMessage } from "../src/worker.js";

const store = {};
globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)) };
Object.defineProperty(globalThis, "navigator", { value: { languages: ["de-DE"] }, configurable: true });
const { _dicts, t, getLang, setLang } = await import("../public/i18n.js");

test("site: dört dilde de aynı anahtarlar var", () => {
  const keys = Object.keys(_dicts.tr).sort();
  for (const l of ["en", "de", "fr"]) assert.deepEqual(Object.keys(_dicts[l]).sort(), keys, l);
});

test("site: HTML'deki her data-i18n anahtarı sözlükte var", () => {
  const html = ["index", "oda"].map((f) => readFileSync(new URL(`../public/${f}.html`, import.meta.url), "utf8")).join("");
  const used = [...html.matchAll(/data-i18n(?:-ph|-title|-aria)?="(\w+)"/g)].map((m) => m[1]);
  assert.ok(used.length > 30);
  for (const k of used) assert.ok(_dicts.tr[k] !== undefined, k);
});

test("site: app.js'deki her t() anahtarı sözlükte var", () => {
  const js = ["app", "common", "oda"].map((f) => readFileSync(new URL(`../public/${f}.js`, import.meta.url), "utf8")).join("");
  for (const m of js.matchAll(/\bt\("(\w+)"/g)) assert.ok(_dicts.tr[m[1]] !== undefined, m[1]);
});

test("site: tarayıcı dili seçilir, değişken doldurulur, seçim saklanır", () => {
  assert.equal(getLang(), "de");
  assert.equal(t("room_created", { n: 7 }), "Raum erstellt (Nr. 7).");
  setLang("fr");
  assert.equal(store["stellarkino.lang"], "fr");
  assert.equal(t("in_hm", { h: 2, m: 5 }), "dans 2 h 5 min");
  setLang("xx");
  assert.equal(getLang(), "fr");
});

test("metinlerde uzun tire yok", () => {
  for (const l of Object.keys(_dicts)) for (const v of Object.values(_dicts[l])) assert.ok(!v.includes("\u2014"), v);
});

test("sunucu: koddaki her Türkçe hata mesajının çevirisi var", () => {
  const src = readFileSync(new URL("../src/worker.js", import.meta.url), "utf8");
  const msgs = [...src.matchAll(/HttpError\(\d+, ("(?:[^"\\]|\\.)*"|`[^`]*`)\)/g)].map((m) => m[1]);
  const literal = msgs.filter((m) => m.startsWith('"')).map((m) => JSON.parse(m));
  assert.ok(literal.length > 20);
  for (const m of literal) for (const l of ["en", "de", "fr"]) assert.notEqual(translate(m, l), m, `${l}: ${m}`);
  // değişkenli mesajlar
  const samples = [
    "Kimlik okunamadı.",
    "İmza uzunluğu geçersiz.",
    "Bilet fiyatı 0 ile 1000 arasında olmalı.",
    "Bahşiş 0 ile 100 arasında olmalı.",
    "İşlem gönderildi ama onayı gecikti. İşlem kodu: abc123",
    "Oda kur: 5 USDC",
    "Bilet al: oda 3",
    "İade al: oda 3",
    "Kazancı çek: oda 3",
    "Odayı iptal et: oda 3",
    "Bahşiş: 1 EURC",
  ];
  for (const m of samples) for (const l of ["en", "de", "fr"]) assert.notEqual(translate(m, l), m, `${l}: ${m}`);
  assert.equal(translate("Bilet al: oda 3", "en"), "Buy ticket: room 3");
  assert.equal(translate("Oda dolu.", "tr"), "Oda dolu.");
});

test("sunucu: kontrat hata mesajları çevrilir", () => {
  for (let i = 1; i <= 15; i++) {
    const tr = simulationMessage(`HostError: Error(Contract, #${i})`);
    for (const l of ["en", "de", "fr"]) assert.notEqual(translate(tr, l), tr, `${l} #${i}`);
  }
  assert.equal(translate(simulationMessage("insufficient balance"), "de"), "Dein Guthaben reicht nicht aus.");
});

test("sunucu: dil seçimi x-lang, sonra Accept-Language, yoksa İngilizce", () => {
  const req = (h) => ({ headers: new Headers(h) });
  assert.equal(pickLang(req({ "x-lang": "fr", "accept-language": "de" })), "fr");
  assert.equal(pickLang(req({ "x-lang": "zz", "accept-language": "de-CH,de;q=0.9" })), "de");
  assert.equal(pickLang(req({ "accept-language": "ja,tr;q=0.5" })), "tr");
  assert.equal(pickLang(req({})), "en");
  assert.deepEqual(LANGS, ["tr", "en", "de", "fr"]);
});
