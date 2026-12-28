// Oda erişimi: mühürlü jetonlar ve biletin zincirden kontrolü.
// Hem Worker hem de izleme odası (Durable Object) kullanır.
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import * as S from "./stellar.js";

export const LIVE_SEC = 24 * 3600; // gösterim başladıktan sonra oda bu kadar açık kalır
export const PASS_TTL_SEC = 12 * 3600;

export function cfg(env) {
  const need = ["RPC_URL", "NETWORK_PASSPHRASE", "VAULT_ID", "FACTORY_ID", "USDC_SAC", "EURC_SAC"];
  for (const k of need) if (!env[k]) throw new Error(`eksik ayar: ${k}`);
  return {
    rpcUrl: env.RPC_URL,
    passphrase: env.NETWORK_PASSPHRASE,
    vault: env.VAULT_ID,
    factory: env.FACTORY_ID,
    tokens: { USDC: env.USDC_SAC, EURC: env.EURC_SAC },
  };
}

export function server(c) {
  return new rpc.Server(c.rpcUrl, { allowHttp: c.rpcUrl.startsWith("http://localhost") });
}

export function cleanText(t, max) {
  if (typeof t !== "string") return "";
  // Görünmeyen ve kontrol karakterlerini at, kısalt. Ekrana textContent ile yazılır.
  const s = t.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200c\u200e-\u200f\u2028-\u202e\u2066-\u2069]/g, "").trim();
  return [...s].slice(0, max).join("");
}

// Bilinen YouTube adres biçimlerinden 11 karakterlik video kimliğini alır.
export function parseYouTubeId(input) {
  if (typeof input !== "string" || input.length > 300) return null;
  const raw = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  let id = null;
  if (host === "youtu.be") id = url.pathname.split("/")[1];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id = url.pathname === "/watch" ? url.searchParams.get("v") : /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(url.pathname)?.[1];
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

// Zincirdeki odayı ve cüzdanların biletlerini tek istekte okur.
export async function readAccess(c, roomId, wallets) {
  const roomKey = S.keys.room(c.vault, roomId);
  const ticketKeys = wallets.map((w) => S.keys.ticket(c.vault, roomId, w));
  const r = await server(c).getLedgerEntries(roomKey, ...ticketKeys);
  const found = new Map(r.entries.map((e) => [e.key.toXDR("base64"), e.val]));
  const v = found.get(roomKey.toXDR("base64"));
  if (!v) return null;
  const room = scValToNative(v.contractData().val());
  const roles = new Map();
  wallets.forEach((w, i) => {
    if (room.cancelled) return;
    if (room.host === w) roles.set(w, "host");
    else if (found.has(ticketKeys[i].toXDR("base64"))) roles.set(w, "viewer");
  });
  return { host: room.host, startsAt: Number(room.starts_at), cancelled: room.cancelled, withdrawn: room.withdrawn, roles };
}

// ---------------- HMAC mühürlü jeton ----------------
async function hmacKey(env) {
  if (!env.HMAC_KEY || env.HMAC_KEY.length < 32) throw new Error("HMAC_KEY tanimli degil");
  return crypto.subtle.importKey("raw", new TextEncoder().encode(env.HMAC_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function seal(env, obj) {
  const data = new TextEncoder().encode(JSON.stringify(obj));
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(env), data));
  return `${S.b64urlEncode(data)}.${S.b64urlEncode(mac)}`;
}

// kind: jetonun amacı. Bir amaç için verilen jeton başka yerde kabul edilmez.
export async function unseal(env, token, kind) {
  if (typeof token !== "string" || token.length > 8000) throw new Error("jeton");
  const [d, m] = token.split(".");
  const data = S.b64urlDecode(d);
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(env), S.b64urlDecode(m), data);
  if (!ok) throw new Error("mac");
  const obj = JSON.parse(new TextDecoder().decode(data));
  if (obj.exp < Math.floor(Date.now() / 1000)) throw new Error("sure");
  if (obj.kind !== kind) throw new Error("amac");
  return obj;
}
