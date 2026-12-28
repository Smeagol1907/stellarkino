// İzleme odası: YouTube adresleri, jeton amaçları ve sahte passkey imzası.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import { cleanText, parseYouTubeId, seal, unseal } from "../src/erisim.js";
import { derToRawLowS, verifyPasskey } from "../src/stellar.js";

test("yalnizca gercek YouTube adresleri kabul edilir", () => {
  for (const u of ["dQw4w9WgXcQ", "https://youtu.be/dQw4w9WgXcQ?t=3", "https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=x", "https://www.youtube.com/embed/dQw4w9WgXcQ", "https://youtube.com/live/dQw4w9WgXcQ"])
    assert.equal(parseYouTubeId(u), "dQw4w9WgXcQ", u);
  for (const u of ["", null, "https://kotu.example/watch?v=dQw4w9WgXcQ", "https://youtube.com.kotu.example/watch?v=dQw4w9WgXcQ", "javascript:alert(1)", "https://youtu.be/kisa", "https://www.youtube.com/watch?v=dQw4w9WgXcQ%22%3E"])
    assert.equal(parseYouTubeId(u), null, String(u));
});

test("oda jetonu islem ya da giris jetonu yerine gecemez", async () => {
  const env = { HMAC_KEY: "x".repeat(48) };
  const exp = Math.floor(Date.now() / 1000) + 60;
  const pass = await seal(env, { kind: "oda", wallet: "C", roomId: 1, exp });
  assert.equal((await unseal(env, pass, "oda")).roomId, 1);
  await assert.rejects(unseal(env, pass, "islem"));
  await assert.rejects(unseal(env, pass, "giris"));
  await assert.rejects(unseal(env, await seal(env, { exp }), "oda"));
});

test("passkey imzasi sunucuda dogrulanir, baska anahtar ve degisik veri reddedilir", async () => {
  const k = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pub = (x) => new Uint8Array(x.publicKey.export({ type: "spki", format: "der" }).subarray(26));
  const auth = new Uint8Array(37).fill(7);
  const cd = new TextEncoder().encode('{"type":"webauthn.get"}');
  const msg = Buffer.concat([auth, createHash("sha256").update(cd).digest()]);
  const raw = derToRawLowS(new Uint8Array(createSign("SHA256").update(msg).sign(k.privateKey)));
  assert.equal(await verifyPasskey(pub(k), auth, cd, raw), true);
  assert.equal(await verifyPasskey(pub(generateKeyPairSync("ec", { namedCurve: "P-256" })), auth, cd, raw), false);
  assert.equal(await verifyPasskey(pub(k), auth, new TextEncoder().encode('{"type":"x"}'), raw), false);
});

test("sohbet metni temizlenir, birlesik emoji bozulmaz", () => {
  assert.equal(cleanText("  a\u202eb\u0000 ", 10), "ab");
  assert.equal(cleanText("👨‍👩‍👧", 10), "👨‍👩‍👧");
  assert.equal(cleanText("x".repeat(400), 300).length, 300);
});
