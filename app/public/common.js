// Ana sayfa ve izleme odasının ortak parçaları. Gizli anahtar tutmaz; passkey'in
// özel anahtarı cihazda kalır.
import { t, getLang } from "./i18n.js";

export const $ = (s) => document.querySelector(s);
export const STORE = "stellarkino.wallet";

export function savedWallet() {
  try {
    const w = JSON.parse(localStorage.getItem(STORE) || "null");
    return w?.address && w?.credId ? w : null;
  } catch {
    return null;
  }
}

export function b64u(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64u(str) {
  const pad = str.length % 4 ? "=".repeat(4 - (str.length % 4)) : "";
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export function short(a) {
  return a ? `${a.slice(0, 6)}…${a.slice(-6)}` : "";
}
export function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

export async function api(path, body) {
  const init = body
    ? { method: "POST", headers: { "content-type": "application/json", "x-lang": getLang() }, body: JSON.stringify(body) }
    : { headers: { "x-lang": getLang() } };
  const r = await fetch(path, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || t("err_server"));
  return j;
}

let toastTimer;
export function toast(msg, kind = "info", sticky = false) {
  const t = $("#toast");
  t.textContent = msg;
  t.dataset.kind = kind;
  // Yeniden açmak, bildirimi açık pencerelerin üstüne taşır.
  if (t.matches(":popover-open")) t.hidePopover();
  t.showPopover();
  clearTimeout(toastTimer);
  if (!sticky) toastTimer = setTimeout(() => t.hidePopover(), 6000);
}

export function friendlyPasskeyError(e) {
  if (e?.name === "NotAllowedError") return t("pk_denied");
  if (e?.name === "InvalidStateError") return t("pk_exists");
  if (e?.name === "SecurityError") return t("pk_https");
  return e?.message || t("err_generic");
}

// Bu cihazdaki passkey ile verilen özeti imzalatır.
export async function signChallenge(credId, challenge) {
  const cred = await navigator.credentials.get({
    publicKey: {
      challenge: unb64u(challenge),
      rpId: location.hostname,
      allowCredentials: [{ type: "public-key", id: unb64u(credId) }],
      userVerification: "required",
      hints: ["client-device"],
      timeout: 120000,
    },
  });
  return {
    authenticatorData: b64u(cred.response.authenticatorData),
    clientDataJSON: b64u(cred.response.clientDataJSON),
    signature: b64u(cred.response.signature),
  };
}

// Sunucunun hazırladığı işlemi passkey ile imzalatıp gönderir.
export async function runAction(me, action, params) {
  toast(t("preparing"), "info", true);
  const p = await api("/api/prepare", { wallet: me.address, action, params });
  toast(t("awaiting", { summary: p.summary }), "info", true);
  const sig = await signChallenge(me.credId, p.challenge);
  toast(t("sending"), "info", true);
  return api("/api/submit", { token: p.token, ...sig });
}

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

export function button(label, cls, onClick) {
  const b = el("button", cls, label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}
