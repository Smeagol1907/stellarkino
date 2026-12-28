// StellarKino sunucusu (Cloudflare Worker).
// Görevleri:
//  1) public/ klasöründeki sayfayı güvenlik başlıklarıyla sunmak,
//  2) passkey cüzdanını fabrikadan kurdurmak,
//  3) kullanıcının işlemlerini hazırlamak, passkey imzasını ekleyip
//     işlem ücretini sponsor hesabıyla ödeyerek ağa göndermek.
// Gizli anahtarlar (SPONSOR_SECRET, HMAC_KEY) yalnızca burada, Worker
// sırlarında durur; tarayıcıya hiçbir zaman gitmez.
import {
  Address,
  Keypair,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { p256 } from "@noble/curves/p256";
import { Buffer } from "node:buffer";
import * as S from "./stellar.js";
import { pickLang, translate } from "./messages.js";
import { LIVE_SEC, PASS_TTL_SEC, cfg, cleanText, parseYouTubeId, readAccess, seal, server, unseal } from "./erisim.js";

import { ipAnahtari, kotayla } from "./sayac.js";

export { Salon } from "./salon.js";
export { Sayac } from "./sayac.js";

const MAX_BODY = 16 * 1024;
const TOKEN_TTL_SEC = 180;
const AUTH_LEDGERS = 60; // imza yaklaşık 5 dakika geçerli
// İşlem başına en çok 10 XLM ücret. Testnet'te 28 Aralık 2026 ölçümü:
// cüzdan kurma 2,91 XLM, oda kurma 3,56 XLM (çoğu kayıt kirası).
const MAX_FEE_STROOPS = 100_000_000n;
const MAX_PRICE = 1000; // bilet fiyatı üst sınırı (USDC/EURC)
const MAX_TIP = 100;
const FAUCET_AMOUNT = 200_000_000n; // 20 USDC
const FAUCET_PER_IP_DAY = 10; // aynı ev, ofis ya da jüri salonundan birden çok kişi deneyebilsin
const ROOMS_SHOWN = 60;
const WALLETS_PER_IP_DAY = 20; // sponsorun XLM'i bir kişi tarafından bitirilemesin
const ROOMS_PER_WALLET_DAY = 10; // oda kurmak sponsora yaklaşık 3,6 XLM'e mal olur
const ROOMS_PER_IP_DAY = 20;
const SENDS_PER_IP_DAY = 300; // bilet, iade, bahşiş, çekme
const SEND_ATTEMPTS = 5;
const SEND_RETRY_MS = 2500;

// ---------------- giriş noktası ----------------
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const lang = pickLang(request);
    let res;
    try {
      if (url.pathname.startsWith("/api/")) {
        res = await api(request, env, url, lang);
      } else {
        res = await env.ASSETS.fetch(request);
      }
    } catch (e) {
      if (e instanceof HttpError) {
        res = json({ error: translate(e.message, lang) }, e.status);
      } else {
        log("hata", { path: url.pathname, message: String(e?.message || e) });
        res = json({ error: translate("Sunucuda bir sorun oldu, biraz sonra tekrar deneyin.", lang) }, 500);
      }
    }
    if (res.status === 101) return res;
    return withSecurityHeaders(res, url);
  },
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// İşlem ağa gittikten sonraki hata: ücret ödendi, günlük hak geri verilmez.
function sentError(status, message) {
  return Object.assign(new HttpError(status, message), { gonderildi: true });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function log(evt, data) {
  console.log(JSON.stringify({ evt, ...data }));
}

function withSecurityHeaders(res, url) {
  const h = new Headers(res.headers);
  // Yalnızca izleme odası sayfası YouTube'un resmi oynatıcısını yükler; paranın
  // onaylandığı ana sayfada dış betik yoktur.
  const oda = url.pathname === "/oda" || url.pathname === "/oda.html";
  h.set(
    "Content-Security-Policy",
    `default-src 'self'; script-src 'self'${oda ? " https://www.youtube.com https://s.ytimg.com" : ""}; style-src 'self'; ` +
      `img-src 'self' data:; connect-src 'self'${oda ? ` wss://${url.host}` : ""}; ` +
      (oda ? "frame-src https://www.youtube-nocookie.com https://www.youtube.com; " : "") +
      "font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  );
  if (url.protocol === "https:") h.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  h.set("X-Frame-Options", "DENY");
  h.set("X-Content-Type-Options", "nosniff");
  // YouTube gömülü oynatıcısı sitenin adresini ister, yoksa videoyu açmaz (hata 153).
  h.set("Referrer-Policy", oda ? "strict-origin-when-cross-origin" : "no-referrer");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  if (url.pathname.startsWith("/api/")) h.set("Vary", "x-lang, accept-language");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

function sponsor(env) {
  if (!env.SPONSOR_SECRET) throw new Error("SPONSOR_SECRET tanimli degil");
  return Keypair.fromSecret(env.SPONSOR_SECRET);
}

// ---------------- API yönlendirme ----------------
async function api(request, env, url, lang = "tr") {
  const ip = ipAnahtari(request.headers.get("cf-connecting-ip") || "yerel");
  const route = `${request.method} ${url.pathname}`;

  const ws = /^\/api\/oda\/([1-9]\d{0,11})\/ws$/.exec(url.pathname);
  if (env.LIMITER) {
    // Oda numarası değiştirilerek sınır aşılamasın: tüm odalar aynı sayaçta.
    const { success } = await env.LIMITER.limit({ key: `${ip}:${ws ? "ws" : url.pathname}` });
    if (!success) {
      log("hiz_siniri", { ip, route });
      throw new HttpError(429, "Çok fazla istek geldi, bir dakika sonra tekrar deneyin.");
    }
  }

  if (ws) return joinSalon(request, env, url, Number(ws[1]), ip);

  let body = null;
  if (request.method === "POST") {
    // CSRF: yalnızca aynı kökenden gelen JSON isteği kabul edilir.
    const origin = request.headers.get("origin");
    if (origin !== url.origin) {
      log("yabanci_koken", { ip, route, origin });
      throw new HttpError(403, "İzin verilmeyen köken.");
    }
    if (!(request.headers.get("content-type") || "").startsWith("application/json")) {
      throw new HttpError(415, "JSON bekleniyordu.");
    }
    const text = await readBody(request);
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, "JSON okunamadı.");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Geçersiz istek.");
  } else if (request.method !== "GET") {
    throw new HttpError(405, "Yöntem desteklenmiyor.");
  }

  const c = cfg(env);
  switch (route) {
    case "GET /api/config":
      return json({ network: c.passphrase, vault: c.vault, factory: c.factory, tokens: c.tokens });
    case "POST /api/wallet/register":
      return json(await registerWallet(env, c, body, ip));
    case "GET /api/wallet":
      return json(await findWallet(env, c, url.searchParams.get("cred"), ip));
    case "GET /api/state":
      return json(await readState(env, c, url.searchParams.get("wallet")));
    case "POST /api/prepare": {
      const out = await prepare(env, c, body, ip);
      return json({ ...out, summary: translate(out.summary, lang) });
    }
    case "POST /api/submit":
      return json(await submit(env, c, body, url, ip));
    case "POST /api/oda/hazirla":
      return json(await prepareEntry(env, body));
    case "POST /api/oda/giris":
      return json(await enterRoom(env, c, body, url, ip));
    case "POST /api/oda/kapat":
      return json(await closeRoom(env, c, body, url, ip));
    case "POST /api/faucet":
      return json(await faucet(env, c, body, ip));
    default:
      throw new HttpError(404, "Bulunamadı.");
  }
}

// Gövdeyi parça parça okur, sınırı geçtiği anda bırakır (dev gövde belleğe alınmaz).
async function readBody(request) {
  const tooBig = () => new HttpError(413, "İstek çok büyük.");
  if (Number(request.headers.get("content-length") || 0) > MAX_BODY) throw tooBig();
  if (!request.body) return "";
  const reader = request.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel().catch(() => {});
      throw tooBig();
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

// ---------------- doğrulayıcılar ----------------
function needWallet(v) {
  if (typeof v !== "string" || !StrKey.isValidContract(v)) throw new HttpError(400, "Cüzdan adresi geçersiz.");
  return v;
}

function needRoomId(v) {
  if (!Number.isSafeInteger(v) || v < 1 || v > 1e12) throw new HttpError(400, "Oda numarası geçersiz.");
  return v;
}

function needToken(c, sym) {
  if (sym !== "USDC" && sym !== "EURC") throw new HttpError(400, "Yalnızca USDC ve EURC kullanılabilir.");
  return c.tokens[sym];
}

function needB64(v, name, min, max) {
  let b;
  try {
    b = S.b64urlDecode(v);
  } catch {
    throw new HttpError(400, `${name} okunamadı.`);
  }
  if (b.length < min || b.length > max) throw new HttpError(400, `${name} uzunluğu geçersiz.`);
  return b;
}

const cleanTitle = (t) => cleanText(t, 80);

// ---------------- cüzdan ----------------
async function registerWallet(env, c, body, ip) {
  const credId = needB64(body.credentialId, "Kimlik", 16, 255);
  const pk = needB64(body.publicKey, "Açık anahtar", 65, 65);
  try {
    p256.ProjectivePoint.fromHex(pk); // eğri üzerinde değilse hata verir
  } catch {
    log("gecersiz_anahtar", { ip });
    throw new HttpError(400, "Açık anahtar geçerli bir P-256 noktası değil.");
  }
  const credKey = `cred:${S.b64urlEncode(credId)}`;
  const pkB64 = S.b64urlEncode(pk);
  const existing = await env.WALLETS.get(credKey);
  if (existing && existing !== pkB64) {
    log("kimlik_cakismasi", { ip });
    throw new HttpError(409, "Bu passkey başka bir anahtarla kayıtlı.");
  }
  if (!existing) await env.WALLETS.put(credKey, pkB64);

  return { address: await ensureWallet(env, c, pk, ip), publicKey: pkB64 };
}

// Cüzdan ağda yoksa kurar. Kayıt yarıda kaldıysa giriş yaparken de tamamlanır.
async function ensureWallet(env, c, pk, ip) {
  const address = S.walletAddressFor(c.factory, pk, c.passphrase);
  const srv = server(c);
  if (!(await contractExists(srv, address))) {
    const op = Operation.invokeContractFunction({
      contract: c.factory,
      function: "deploy",
      args: [xdr.ScVal.scvBytes(Buffer.from(pk))],
    });
    const limit = () => {
      log("cuzdan_siniri", { ip });
      return new HttpError(429, "Bu bağlantıdan bugün çok fazla hesap açıldı, yarın tekrar deneyin.");
    };
    await kotayla(env, [{ ad: `yeni:${ip}`, limit: WALLETS_PER_IP_DAY, hata: limit }], () =>
      sponsorSubmit(env, c, srv, op, { allowSourceAuth: false }),
    );
    log("cuzdan_kuruldu", { address });
  }
  return address;
}

async function findWallet(env, c, cred, ip) {
  const credId = needB64(cred, "Kimlik", 16, 255);
  const pkB64 = await env.WALLETS.get(`cred:${S.b64urlEncode(credId)}`);
  if (!pkB64) throw new HttpError(404, "Bu passkey ile açılmış bir hesap yok. Önce Passkey ile hesap aç düğmesini kullanın.");
  return { address: await ensureWallet(env, c, S.b64urlDecode(pkB64), ip), publicKey: pkB64 };
}

async function contractExists(srv, id) {
  const r = await srv.getLedgerEntries(S.instanceKey(id));
  return r.entries.length > 0;
}

// ---------------- okuma ----------------
async function readState(env, c, wallet) {
  if (wallet) needWallet(wallet);
  const srv = server(c);
  const inst = await srv.getLedgerEntries(S.instanceKey(c.vault));
  if (!inst.entries.length) throw new HttpError(503, "Bilet kasası bulunamadı.");
  const next = S.nextRoomIdFromInstance(inst.entries[0].val);
  const ids = [];
  for (let id = next - 1; id >= 1 && ids.length < ROOMS_SHOWN; id--) ids.push(id);

  const want = [];
  for (const id of ids) {
    want.push(["room", id, S.keys.room(c.vault, id)]);
    if (wallet) want.push(["ticket", id, S.keys.ticket(c.vault, id, wallet)]);
  }
  if (wallet) {
    want.push(["bal", "USDC", S.keys.balance(c.tokens.USDC, wallet)]);
    want.push(["bal", "EURC", S.keys.balance(c.tokens.EURC, wallet)]);
  }
  const found = new Map();
  if (want.length) {
    const r = await srv.getLedgerEntries(...want.map((w) => w[2]));
    for (const e of r.entries) found.set(e.key.toXDR("base64"), e.val);
  }
  const get = (k) => found.get(k.toXDR("base64"));

  const tokenSym = Object.fromEntries(Object.entries(c.tokens).map(([s, a]) => [a, s]));
  const saved = new Map(await Promise.all(ids.map(async (id) => [id, await env.WALLETS.getWithMetadata(`room:${id}`)])));
  const rooms = [];
  for (const id of ids) {
    const v = get(S.keys.room(c.vault, id));
    if (!v) continue;
    const r = scValToNative(v.contractData().val());
    rooms.push({
      id,
      closed: Boolean(saved.get(id)?.metadata?.closed), // sahibi listelerden kaldırdı
      title: cleanTitle(saved.get(id)?.value || ""), // boşsa site kendi dilinde "Oda N" yazar
      host: r.host,
      token: tokenSym[r.token] || "?",
      price: S.formatAmount(r.price),
      startsAt: Number(r.starts_at),
      maxSeats: Number(r.max_seats),
      sold: Number(r.sold),
      cancelled: r.cancelled,
      withdrawn: r.withdrawn,
      feeBps: Number(r.fee_bps),
      hasTicket: wallet ? Boolean(get(S.keys.ticket(c.vault, id, wallet))) : false,
      isHost: wallet ? r.host === wallet : false,
    });
  }
  const balances = {};
  if (wallet) {
    for (const sym of ["USDC", "EURC"]) {
      const v = get(S.keys.balance(c.tokens[sym], wallet));
      balances[sym] = v ? S.formatAmount(scValToNative(v.contractData().val()).amount) : "0";
    }
  }
  return { rooms, balances, now: Math.floor(Date.now() / 1000) };
}

// ---------------- işlem hazırlama ----------------
function buildCall(c, wallet, action, p) {
  const w = new Address(wallet).toScVal();
  const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
  const now = Math.floor(Date.now() / 1000);
  switch (action) {
    case "create_room": {
      const token = needToken(c, p.token);
      let price;
      try {
        price = S.parseAmount(String(p.price), MAX_PRICE);
      } catch {
        throw new HttpError(400, `Bilet fiyatı 0 ile ${MAX_PRICE} arasında olmalı.`);
      }
      const startsAt = Number(p.startsAt);
      if (!Number.isSafeInteger(startsAt) || startsAt < now + 60 || startsAt > now + 30 * 86400) {
        throw new HttpError(400, "Gösterim zamanı en az 1 dakika, en çok 30 gün sonra olmalı.");
      }
      const seats = Number(p.maxSeats ?? 0);
      if (!Number.isInteger(seats) || seats < 0 || seats > 10000) throw new HttpError(400, "Koltuk sayısı geçersiz.");
      let videoId = null;
      if (p.video) {
        videoId = parseYouTubeId(p.video);
        if (!videoId) throw new HttpError(400, "YouTube linki okunamadı.");
      }
      return {
        videoId,
        startsAt,
        args: [w, new Address(token).toScVal(), nativeToScVal(price, { type: "i128" }), u64(startsAt), nativeToScVal(seats, { type: "u32" })],
        title: cleanTitle(p.title) || "Film gecesi",
        summary: `Oda kur: ${S.formatAmount(price)} ${p.token}`,
      };
    }
    case "buy_ticket":
      return { args: [w, u64(needRoomId(p.roomId))], summary: `Bilet al: oda ${p.roomId}` };
    case "refund":
      return { args: [w, u64(needRoomId(p.roomId))], summary: `İade al: oda ${p.roomId}` };
    case "withdraw":
      return { args: [u64(needRoomId(p.roomId))], summary: `Kazancı çek: oda ${p.roomId}`, closeRoom: p.close === true ? p.roomId : null };
    case "cancel_room":
      return { args: [u64(needRoomId(p.roomId))], summary: `Odayı iptal et: oda ${p.roomId}` };
    case "tip": {
      const token = needToken(c, p.token);
      let amount;
      try {
        amount = S.parseAmount(String(p.amount), MAX_TIP);
      } catch {
        throw new HttpError(400, `Bahşiş 0 ile ${MAX_TIP} arasında olmalı.`);
      }
      return {
        args: [w, u64(needRoomId(p.roomId)), new Address(token).toScVal(), nativeToScVal(amount, { type: "i128" })],
        summary: `Bahşiş: ${S.formatAmount(amount)} ${p.token}`,
      };
    }
    default:
      throw new HttpError(400, "Bilinmeyen işlem.");
  }
}

async function prepare(env, c, body, ip) {
  const wallet = needWallet(body.wallet);
  const action = String(body.action || "");
  const call = buildCall(c, wallet, action, body.params || {});
  const srv = server(c);
  const op = Operation.invokeContractFunction({ contract: c.vault, function: action, args: call.args });
  const sim = await simulate(env, c, srv, op);
  if (rpc.Api.isSimulationError(sim)) {
    throw new HttpError(400, simulationMessage(sim.error));
  }
  let entry;
  try {
    entry = S.checkAuthEntries(sim.result?.auth || [], {
      wallet,
      vault: c.vault,
      fn: action,
      tokens: Object.values(c.tokens),
    });
  } catch (e) {
    log("yetki_reddi", { ip, action, reason: e.message });
    throw new HttpError(400, "Bu işlem cüzdanınızın imzasını gerektirmiyor ya da izin verilmeyen bir şey içeriyor.");
  }
  const validUntil = sim.latestLedger + AUTH_LEDGERS;
  const payload = S.authPayload(entry, validUntil, c.passphrase);
  const token = await seal(env, {
    wallet,
    action,
    args: call.args.map((a) => a.toXDR("base64")),
    entry: entry.toXDR("base64"),
    validUntil,
    title: call.title || null,
    videoId: call.videoId || null,
    startsAt: call.startsAt || null,
    closeRoom: call.closeRoom || null,
    kind: "islem",
    exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC,
  });
  return { token, challenge: S.b64urlEncode(payload), summary: call.summary };
}

// ---------------- imzalı işlemi gönderme ----------------
async function submit(env, c, body, url, ip) {
  let t;
  try {
    t = await unseal(env, body.token, "islem");
  } catch {
    log("token_reddi", { ip });
    throw new HttpError(400, "İşlem süresi doldu, lütfen tekrar deneyin.");
  }
  const authenticatorData = needB64(body.authenticatorData, "authenticatorData", 37, 1024);
  const clientDataJSON = needB64(body.clientDataJSON, "clientDataJSON", 20, 1024);
  const der = needB64(body.signature, "İmza", 8, 80);

  const entry = xdr.SorobanAuthorizationEntry.fromXDR(t.entry, "base64");
  const payload = S.authPayload(entry, t.validUntil, c.passphrase);
  let raw;
  try {
    S.checkClientData(clientDataJSON, payload, [url.origin]);
    await S.checkAuthenticatorData(authenticatorData, url.hostname);
    raw = S.derToRawLowS(der);
  } catch (e) {
    log("imza_reddi", { ip, reason: e.message });
    throw new HttpError(400, "Passkey imzası bu işlemle eşleşmiyor.");
  }
  const signed = S.attachPasskeySignature(entry, t.validUntil, {
    authenticatorData,
    clientDataJSON,
    signatureRaw: raw,
  });
  const op = Operation.invokeContractFunction({
    contract: c.vault,
    function: t.action,
    args: t.args.map((a) => xdr.ScVal.fromXDR(a, "base64")),
    auth: [signed],
  });
  const srv = server(c);
  const limit = (evt) => () => {
    log(evt, { ip, wallet: t.wallet });
    return new HttpError(429, "Bugünlük işlem sınırına ulaşıldı, yarın tekrar deneyin.");
  };
  const quotas = [{ ad: `islem:${ip}`, limit: SENDS_PER_IP_DAY, hata: limit("islem_siniri") }];
  if (t.action === "create_room") {
    quotas.push(
      { ad: `oda-ip:${ip}`, limit: ROOMS_PER_IP_DAY, hata: limit("oda_siniri") },
      { ad: `oda:${t.wallet}`, limit: ROOMS_PER_WALLET_DAY, hata: limit("oda_siniri") },
    );
  }
  const result = await kotayla(env, quotas, () => sponsorSubmit(env, c, srv, op, { allowSourceAuth: false }));
  let value = null;
  try {
    value = result.returnValue ? scValToNative(result.returnValue) : null;
  } catch {
    value = null;
  }
  if (t.action === "create_room" && typeof value === "bigint") {
    await env.WALLETS.put(`room:${value}`, t.title || "Film gecesi");
    if (t.videoId) {
      // Oda kuruldu; video kaydı aksarsa sahibi odanın içinden yeniden ekleyebilir.
      await salon(env, Number(value))
        .fetch("https://salon/video", { method: "POST", body: JSON.stringify({ videoId: t.videoId, roomId: Number(value), startsAt: t.startsAt }) })
        .catch((e) => log("video_kaydi", { message: String(e?.message || e) }));
    }
  }
  if (t.closeRoom) await markClosed(env, t.closeRoom);
  log("islem_gitti", { action: t.action, wallet: t.wallet, hash: result.hash });
  return { hash: result.hash, value: typeof value === "bigint" ? value.toString() : value };
}

// ---------------- izleme odası ----------------
function salon(env, roomId) {
  return env.SALON.get(env.SALON.idFromName(`${env.VAULT_ID}:${roomId}`));
}

async function joinSalon(request, env, url, roomId, ip) {
  if ((request.headers.get("upgrade") || "").toLowerCase() !== "websocket") throw new HttpError(426, "Geçersiz istek.");
  if (request.headers.get("origin") !== url.origin) {
    log("yabanci_koken", { ip, route: "ws" });
    throw new HttpError(403, "İzin verilmeyen köken.");
  }
  const headers = new Headers(request.headers);
  headers.set("x-oda", String(roomId));
  return salon(env, roomId).fetch(new Request("https://salon/ws", { headers }));
}

// Cüzdanın gerçekten bu kişide olduğunu göstermek için imzalanacak rastgele değer.
async function prepareEntry(env, body) {
  const wallet = needWallet(body.wallet);
  const roomId = needRoomId(body.roomId);
  const challenge = S.b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
  const kind = body.purpose === "kapat" ? "kapat" : "giris";
  const token = await seal(env, { kind, wallet, roomId, challenge, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC });
  return { token, challenge };
}

// İmzanın, jetondaki cüzdanın passkey'inden geldiğini doğrular.
async function verifyOwner(env, c, body, url, ip, kind) {
  let t;
  try {
    t = await unseal(env, body.token, kind);
  } catch {
    log("token_reddi", { ip });
    throw new HttpError(400, "İşlem süresi doldu, lütfen tekrar deneyin.");
  }
  const credId = needB64(body.credentialId, "Kimlik", 16, 255);
  const authenticatorData = needB64(body.authenticatorData, "authenticatorData", 37, 1024);
  const clientDataJSON = needB64(body.clientDataJSON, "clientDataJSON", 20, 1024);
  const der = needB64(body.signature, "İmza", 8, 80);
  const pkB64 = await env.WALLETS.get(`cred:${S.b64urlEncode(credId)}`);
  let ok = false;
  try {
    const pk = S.b64urlDecode(pkB64 || "");
    if (S.walletAddressFor(c.factory, pk, c.passphrase) !== t.wallet) throw new Error("cuzdan baska passkey'in");
    S.checkClientData(clientDataJSON, S.b64urlDecode(t.challenge), [url.origin]);
    await S.checkAuthenticatorData(authenticatorData, url.hostname);
    ok = await S.verifyPasskey(pk, authenticatorData, clientDataJSON, S.derToRawLowS(der));
  } catch (e) {
    log("giris_reddi", { ip, reason: e.message });
  }
  if (!ok) throw new HttpError(403, "Passkey imzası bu cüzdanla eşleşmiyor.");
  return t;
}

// Oda listelerden kalkar. Bileti olanlar gösterim bitene kadar girmeye devam eder.
async function markClosed(env, roomId) {
  const title = (await env.WALLETS.get(`room:${roomId}`)) || "";
  await env.WALLETS.put(`room:${roomId}`, title, { metadata: { closed: true } });
}

async function closeRoom(env, c, body, url, ip) {
  const t = await verifyOwner(env, c, body, url, ip, "kapat");
  const access = await readAccess(c, t.roomId, []);
  if (!access) throw new HttpError(404, "Oda bulunamadı.");
  if (access.host !== t.wallet) {
    log("yetkisiz_kapatma", { ip, room: t.roomId });
    throw new HttpError(403, "Bu odayı yalnızca sahibi kapatabilir.");
  }
  if (!access.cancelled && !access.withdrawn) throw new HttpError(400, "Önce kazancını çek ya da odayı iptal et.");
  await markClosed(env, t.roomId);
  return { ok: true };
}

async function enterRoom(env, c, body, url, ip) {
  const t = await verifyOwner(env, c, body, url, ip, "giris");
  const access = await readAccess(c, t.roomId, [t.wallet]);
  if (!access) throw new HttpError(404, "Oda bulunamadı.");
  if (access.cancelled) throw new HttpError(403, "Oda iptal edilmiş.");
  if (!access.roles.has(t.wallet)) {
    log("biletsiz_giris", { ip, room: t.roomId });
    throw new HttpError(403, "Bu odaya biletiniz yok.");
  }
  const now = Math.floor(Date.now() / 1000);
  if (now >= access.startsAt + LIVE_SEC) throw new HttpError(403, "Bu gösterim sona erdi.");
  return { pass: await seal(env, { kind: "oda", wallet: t.wallet, roomId: t.roomId, exp: now + PASS_TTL_SEC }) };
}

// ---------------- deneme USDC'si ----------------
async function faucet(env, c, body, ip) {
  const wallet = needWallet(body.wallet);
  const taken = () => new HttpError(429, "Bu cüzdan deneme USDC'sini zaten aldı.");
  if (await env.WALLETS.get(`faucet:${wallet}`)) throw taken();
  const srv = server(c);
  if (!(await contractExists(srv, wallet))) throw new HttpError(400, "Önce cüzdanınızı oluşturun.");
  const sp = sponsor(env);
  const op = Operation.invokeContractFunction({
    contract: c.tokens.USDC,
    function: "transfer",
    args: [new Address(sp.publicKey()).toScVal(), new Address(wallet).toScVal(), nativeToScVal(FAUCET_AMOUNT, { type: "i128" })],
  });
  // Yalnızca burada sponsorun kendi imzasına izin verilir: tutar ve alıcı sunucuda sabittir.
  const quotas = [
    { ad: `musluk:${wallet}`, limit: 1, kalici: true, hata: taken },
    {
      ad: `musluk-ip:${ip}`,
      limit: FAUCET_PER_IP_DAY,
      hata: () => new HttpError(429, "Bu bağlantının bugünkü deneme USDC'si hakkı doldu, yarın tekrar deneyin."),
    },
  ];
  const r = await kotayla(env, quotas, () => sponsorSubmit(env, c, srv, op, { allowSourceAuth: true })).catch((e) => {
    if (e.message !== "Bakiyeniz yetmiyor.") throw e;
    log("musluk_bos", {});
    throw new HttpError(503, "Deneme USDC'si şu an bitti, biraz sonra tekrar deneyin.");
  });
  await env.WALLETS.put(`faucet:${wallet}`, "1");
  log("musluk", { wallet, hash: r.hash });
  return { hash: r.hash, amount: S.formatAmount(FAUCET_AMOUNT) };
}

// ---------------- ortak: simülasyon ve gönderim ----------------
async function simulate(env, c, srv, op) {
  const sp = sponsor(env);
  const acct = await srv.getAccount(sp.publicKey());
  const tx = new TransactionBuilder(acct, { fee: "100", networkPassphrase: c.passphrase })
    .addOperation(op)
    .setTimeout(60)
    .build();
  return srv.simulateTransaction(tx);
}

async function sponsorSubmit(env, c, srv, op, { allowSourceAuth }) {
  const sp = sponsor(env);
  for (let attempt = 0; attempt < SEND_ATTEMPTS; attempt++) {
    const acct = await srv.getAccount(sp.publicKey());
    const tx = new TransactionBuilder(acct, { fee: "100", networkPassphrase: c.passphrase })
      .addOperation(op)
      .setTimeout(60)
      .build();
    const sim = await srv.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new HttpError(400, simulationMessage(sim.error));
    // Sponsor hesabı adına yetki istenmesi para çekme anlamına gelebilir: reddet.
    const needs = sim.result?.auth || [];
    const opAuth = op.body().invokeHostFunctionOp().auth() || [];
    if (!allowSourceAuth && opAuth.length === 0 && needs.length > 0) {
      throw new HttpError(400, "Bu işlem beklenmeyen bir imza istiyor.");
    }
    for (const e of needs) {
      if (e.credentials().switch().name === "sorobanCredentialsSourceAccount" && !allowSourceAuth) {
        log("sponsor_yetkisi_istendi", {});
        throw new HttpError(400, "Bu işlem beklenmeyen bir imza istiyor.");
      }
    }
    const prepared = rpc.assembleTransaction(tx, sim).build();
    if (BigInt(prepared.fee) > MAX_FEE_STROOPS) {
      log("ucret_cok_yuksek", { fee: String(prepared.fee) });
      throw new HttpError(400, "İşlem ücreti beklenenden yüksek çıktı.");
    }
    prepared.sign(sp);
    const sent = await srv.sendTransaction(prepared);
    // Aynı anda başka bir kullanıcının işlemi sponsor hesabının sırasını almış olabilir:
    // ledger kapanmasını bekleyip yeni sıra numarasıyla tekrar dene.
    if (sent.status === "TRY_AGAIN_LATER" || (sent.status === "ERROR" && sent.errorResult?.result().switch().name === "txBadSeq")) {
      await new Promise((r) => setTimeout(r, SEND_RETRY_MS));
      continue;
    }
    if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") {
      log("gonderim_hatasi", { status: sent.status });
      throw new HttpError(502, "İşlem ağa gönderilemedi.");
    }
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1200));
      const got = await srv.getTransaction(sent.hash);
      if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { hash: sent.hash, returnValue: got.returnValue };
      }
      if (got.status === rpc.Api.GetTransactionStatus.FAILED) {
        log("islem_basarisiz", { hash: sent.hash });
        throw sentError(400, "İşlem ağda başarısız oldu.");
      }
    }
    throw sentError(504, `İşlem gönderildi ama onayı gecikti. İşlem kodu: ${sent.hash}`);
  }
  throw new HttpError(503, "Ağ meşgul, biraz sonra tekrar deneyin.");
}

// Kontrat hata kodlarını Türkçe mesaja çevirir.
const CONTRACT_ERRORS = {
  1: "Platform payı çok yüksek.",
  2: "Bu token kabul edilmiyor.",
  3: "Bilet fiyatı geçersiz.",
  4: "Tutar geçersiz.",
  5: "Koltuk sayısı geçersiz.",
  6: "Gösterim zamanı geçmişte.",
  7: "Oda bulunamadı.",
  8: "Oda iptal edilmiş.",
  9: "Oda dolu.",
  10: "Bu odaya zaten biletiniz var.",
  11: "Bu odaya biletiniz yok.",
  12: "İade süresi kapandı.",
  13: "Gösterim henüz başlamadı.",
  14: "Kazanç zaten çekildi.",
  15: "Hesaplama taşması.",
};

export function simulationMessage(err) {
  // USDC/EURC kontratının "bakiye yetersiz" hatası da #10'dur; kasanın
  // #10'u ("zaten biletiniz var") ile karışmasın diye metne önce bakılır.
  if (/balance is not (sufficient|within)/i.test(String(err))) return "Bakiyeniz yetmiyor.";
  // Token kontratının #13'ü "alıcıda güven hattı yok" demektir, kasanınki "gösterim başlamadı".
  if (/trustline/i.test(String(err))) return "Alıcı hesap bu para birimini henüz kabul etmiyor. Kısa süre sonra tekrar deneyin.";
  const m = /Error\(Contract, #(\d+)\)/.exec(String(err || ""));
  if (m && CONTRACT_ERRORS[m[1]]) return CONTRACT_ERRORS[m[1]];
  if (/balance|insufficient|resulting balance/i.test(String(err))) return "Bakiyeniz yetmiyor.";
  return "İşlem şu an yapılamıyor.";
}

export const _test = { seal, unseal, buildCall, cleanTitle, withSecurityHeaders, api, HttpError };
