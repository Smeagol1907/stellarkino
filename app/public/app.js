// StellarKino ön yüzü. Gizli anahtar tutmaz; passkey'in özel anahtarı
// telefonda/bilgisayarda kalır. Sunucu yalnızca imzalanacak özeti verir
// ve imzalı işlemi ağa gönderir.
import { t, getLang, setLang, applyStatic, locale, _dicts } from "./i18n.js";
import { $, STORE, api, b64u, button, el, friendlyPasskeyError, randomBytes, runAction, savedWallet, short, signChallenge, toast } from "./common.js";
import { poster, FILMS } from "./posters.js";
import Swiper from "./vendor/swiper.js";

let cfg = null;
let me = null; // { credId, address }
let busy = false;

// SPKI (91 bayt) içinden 65 baytlık P-256 noktasını alır.
function spkiToPoint(spki) {
  const b = new Uint8Array(spki);
  if (b.length !== 91 || b[26] !== 4) throw new Error(t("pk_type"));
  return b.slice(26);
}

// ---------- passkey ----------
async function register() {
  const cred = await navigator.credentials.create({
    publicKey: {
      rp: { name: "StellarKino", id: location.hostname },
      user: { id: randomBytes(16), name: `stellarkino-${new Date().toISOString().slice(0, 10)}`, displayName: t("display_name") },
      challenge: randomBytes(32),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
      // Yalnızca bu cihazın passkey'i: QR ile başka telefona bağlanma sık sık yarıda kalıyor.
      authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "required", userVerification: "required" },
      hints: ["client-device"],
      attestation: "none",
      timeout: 120000,
    },
  });
  const spki = cred.response.getPublicKey?.();
  if (!spki) throw new Error(t("pk_nokey"));
  toast(t("wallet_creating"), "info", true);
  const w = await api("/api/wallet/register", { credentialId: b64u(cred.rawId), publicKey: b64u(spkiToPoint(spki)) });
  return { credId: b64u(cred.rawId), address: w.address };
}

async function login() {
  const cred = await navigator.credentials.get({
    publicKey: { challenge: randomBytes(32), rpId: location.hostname, userVerification: "required", hints: ["client-device"], timeout: 120000 },
  });
  const w = await api(`/api/wallet?cred=${encodeURIComponent(b64u(cred.rawId))}`);
  return { credId: b64u(cred.rawId), address: w.address };
}

async function act(action, params, doneMsg) {
  if (busy) return false;
  busy = true;
  document.body.classList.add("busy");
  try {
    const r = await runAction(me, action, params);
    closeDialogs();
    toast(doneMsg(r), "ok");
    await refresh();
    return true;
  } catch (e) {
    toast(friendlyPasskeyError(e), "err");
    return false;
  } finally {
    busy = false;
    document.body.classList.remove("busy");
  }
}

// ---------- ekran ----------
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const YEARS = { moon: 1902, castle: 1922, train: 1926, city: 1920, sea: 1916, stage: 1925, desert: 1924, jungle: 1925 };
// Gömülmeye açık YouTube yüklemeleri (28 Aralık 2026'da denendi). Oda kuran değiştirebilir.
const VIDEOS = {
  moon: "qcyZ70tO9-Q", castle: "Ydxl9Gi2jIM", train: "0sUlbN67iFQ", city: "zV00ylxcwXw",
  sea: "QsrXuyjci7U", stage: "xZeMB8rbDAs", desert: "1ufCCAbb7dA", jungle: "QJaXxY3citM",
};
let last = null; // son okunan durum
let swipers = [];
let pendingRoom = null; // giriş yapınca açılacak oda
let tipRoom = null;

function showApp() {
  $("#welcome").hidden = true;
  $("#how").hidden = true;
  $("#signin").hidden = true;
  $("#wallet-open").hidden = false;
  $("#addr").textContent = short(me.address);
  $("#addr").title = me.address;
  $("#explorer").href = `https://stellar.expert/explorer/testnet/contract/${me.address}`;
  return refresh();
}

function showWelcome() {
  $("#welcome").hidden = false;
  $("#how").hidden = false;
  $("#signin").hidden = false;
  $("#wallet-open").hidden = true;
  $("#billboard").hidden = true;
  return refresh();
}

function fmtTime(ts) {
  return new Date(ts * 1000).toLocaleString(locale(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function untilText(ts, now) {
  const d = ts - now;
  if (d <= 0) return t("started");
  const h = Math.floor(d / 3600);
  const m = Math.floor((d % 3600) / 60);
  if (h >= 24) return t("in_days", { n: Math.floor(h / 24) });
  if (h > 0) return t("in_hm", { h, m });
  return t("in_m", { m });
}

function closeDialogs() {
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
}
function openDialog(sel) {
  closeDialogs();
  $(sel).showModal();
}
function needAuth(room = null) {
  if (me) return false;
  pendingRoom = room;
  openDialog("#auth");
  return true;
}

// Oda adı bilinen klasiklerden biriyse (hangi dilde yazılırsa yazılsın) onun sahnesi kullanılır.
const norm = (x) => x.trim().toLowerCase();
const filmByTitle = new Map();
for (const f of FILMS) for (const d of Object.values(_dicts)) filmByTitle.set(norm(d[`film_${f}`]), f);
const artFor = (title) => poster(title, filmByTitle.get(norm(title)));

function posterBox(title) {
  const p = el("span", "poster");
  p.append(artFor(title), el("span", "poster-title", title));
  return p;
}

const isFull = (r) => r.maxSeats > 0 && r.sold >= r.maxSeats;
const isUpcoming = (r) => !r.cancelled && r.startsAt > last.now;
const LIVE_SEC = 24 * 3600; // sunucudaki süreyle aynı (src/erisim.js)
const isLive = (r) => !r.cancelled && r.startsAt <= last.now && last.now < r.startsAt + LIVE_SEC;
const canEnter = (r) => (r.hasTicket || r.isHost) && (isUpcoming(r) || isLive(r));

function badgeFor(r) {
  if (r.cancelled) return el("span", "badge bad", t("b_cancelled"));
  if (r.hasTicket) return el("span", "badge good", t("b_ticket"));
  if ((isUpcoming(r) || isLive(r)) && isFull(r)) return el("span", "badge", t("b_full"));
  if (r.isHost) return el("span", "badge", t("b_host"));
  return null;
}

function buyButton(r, cls) {
  return button(t("buy"), cls, () => {
    if (needAuth(r.id)) return;
    act("buy_ticket", { roomId: r.id }, () => t("bought")).then((ok) => {
      const now = ok && last.rooms.find((x) => x.id === r.id);
      if (now) openRoom(now); // sıradaki adım: odaya gir
    });
  });
}
const canBuy = (r) => (isUpcoming(r) || isLive(r)) && !r.withdrawn && !r.hasTicket && !isFull(r);
const enterButton = (r, cls) => button(t("enter"), cls, () => (location.href = `/oda?id=${r.id}`));

function roomActions(r) {
  const acts = el("div", "acts");
  const started = r.startsAt <= last.now;
  if (canEnter(r)) acts.append(enterButton(r, "btn accent"));
  if (canBuy(r) && !r.isHost) acts.append(buyButton(r, "btn main"));
  if (r.hasTicket && (!started || r.cancelled) && !r.withdrawn) {
    acts.append(button(t("refund"), "btn", () => act("refund", { roomId: r.id }, () => t("refunded"))));
  }
  if (!r.cancelled && !r.isHost) {
    acts.append(
      button(t("tip_btn"), "btn", () => {
        if (needAuth(r.id)) return;
        tipRoom = r;
        $("#tip-room").textContent = t("tip_room", { title: r.title });
        openDialog("#tip-dialog");
      }),
    );
  }
  if (r.isHost && started && !r.cancelled && !r.withdrawn && r.sold > 0) {
    acts.append(button(t("withdraw"), "btn main", () => act("withdraw", { roomId: r.id }, () => t("withdrawn"))));
  }
  if (r.isHost && started && !r.cancelled) acts.append(button(t("close_room"), "btn", () => closeRoom(r)));
  if (r.isHost && !r.cancelled && !r.withdrawn && (!started || r.sold > 0)) {
    acts.append(
      button(t("cancel_room"), "btn danger", () => {
        if (confirm(t("cancel_confirm"))) act("cancel_room", { roomId: r.id }, () => t("room_cancelled"));
      }),
    );
  }
  return acts;
}

// Biten odayı listelerden kaldırır. Satış yoksa kontratta iptal edilir, satış
// varsa önce kazanç çekilir; para kontratta unutulmaz.
async function closeRoom(r) {
  if (r.sold === 0 && !r.withdrawn) {
    if (confirm(t("close_confirm"))) act("cancel_room", { roomId: r.id }, () => t("room_closed"));
    return;
  }
  if (!r.withdrawn) {
    if (confirm(t("close_confirm_pay")) && (await act("withdraw", { roomId: r.id, close: true }, () => t("room_closed_pay")))) hideRoom(r.id);
    return;
  }
  if (busy || !confirm(t("close_confirm"))) return;
  await once(async () => {
    try {
      const p = await api("/api/oda/hazirla", { wallet: me.address, roomId: r.id, purpose: "kapat" });
      const sig = await signChallenge(me.credId, p.challenge);
      await api("/api/oda/kapat", { token: p.token, credentialId: me.credId, ...sig });
      closeDialogs();
      hideRoom(r.id);
      toast(t("room_closed"), "ok");
    } catch (e) {
      toast(friendlyPasskeyError(e), "err");
    }
  });
}

// Sunucudaki kayıt en geç bir dakikada her yere yayılır, bu tarayıcıda hemen kalksın.
const closedHere = new Set();
function hideRoom(id) {
  closedHere.add(id);
  for (const r of last.rooms) if (r.id === id) r.closed = true;
  render();
}

// ---------- ayrıntı penceresi: afiş karttan pencereye büyür ----------
function openDetail(title, fill, from) {
  const show = () => {
    const hero = el("div", "detail-hero");
    const h = el("h2", null, title);
    h.id = "detail-title";
    hero.append(artFor(title), h);
    const body = el("div", "detail-info");
    fill(body);
    $("#detail-body").replaceChildren(hero, body);
    openDialog("#detail");
    return hero;
  };
  if (!document.startViewTransition || reduceMotion || !from) return void show();
  from.style.viewTransitionName = "poster";
  const vt = document.startViewTransition(() => {
    from.style.viewTransitionName = "";
    show().style.viewTransitionName = "poster";
  });
  vt.finished.finally(() => {
    const hero = $(".detail-hero");
    if (hero) hero.style.viewTransitionName = "";
  });
}

function openRoom(r, from) {
  openDetail(r.title, (body) => {
    const line = el("p", "when", isUpcoming(r) ? `${fmtTime(r.startsAt)}, ${untilText(r.startsAt, last.now)}` : fmtTime(r.startsAt));
    const badge = badgeFor(r);
    if (badge) line.prepend(badge);
    const meta = el("dl", "meta");
    const add = (k, v) => {
      const dd = el("dd");
      dd.append(v);
      meta.append(el("dt", null, k), dd);
    };
    add(t("m_price"), `${r.price} ${r.token}`);
    add(t("m_sold"), `${r.sold} / ${r.maxSeats || t("unlimited")}`);
    const host = el("a", "link", short(r.host));
    host.href = `https://stellar.expert/explorer/testnet/${r.host.startsWith("C") ? "contract" : "account"}/${encodeURIComponent(r.host)}`;
    host.target = "_blank";
    host.rel = "noopener noreferrer";
    add(t("m_host"), host);
    body.append(line, roomActions(r));
    if (isLive(r) && canBuy(r) && !r.isHost) body.append(el("p", "hint", t("late_note")));
    else if (canEnter(r) && isUpcoming(r)) body.append(el("p", "hint", t("early_note")));
    body.append(meta);
  }, from);
}

function openCreate(title) {
  if (needAuth()) return;
  const f = $("#create-form");
  if (title) {
    f.title.value = title;
    f.video.value = `https://youtu.be/${VIDEOS[filmByTitle.get(norm(title))]}`;
  }
  // Varsayılan gösterim zamanı: en az 1 saat sonrası, dakikası yuvarlak.
  const d = new Date(Date.now() + 2 * 3600_000);
  d.setMinutes(0, 0, 0);
  f.startsAt.value = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  previewCreate();
  openDialog("#create");
}
function previewCreate() {
  const v = $("#create-form").title.value.trim();
  $("#create-preview").replaceChildren(artFor(v || t("f_title")), el("span", "poster-title", v || t("f_title")));
}

function openIdea(f, from) {
  const title = t(`film_${f}`);
  openDetail(title, (body) => {
    const acts = el("div", "acts");
    acts.append(button(t("idea_btn"), "btn main", () => openCreate(title)));
    body.append(el("p", "when", t("silent", { y: YEARS[f] })), acts, el("p", "hint", t("create_hint")));
  }, from);
}

// ---------- kartlar ve kayan sıralar ----------
function card(title, line, onOpen, { badge, quick } = {}) {
  const c = el("article", "card swiper-slide");
  const open = button(null, "card-open", () => onOpen(open.firstChild));
  open.setAttribute("aria-label", `${title}, ${line}`);
  open.append(posterBox(title));
  if (badge) open.firstChild.append(badge);
  const foot = el("div", "card-foot");
  foot.append(el("span", null, line));
  if (quick) foot.append(quick);
  c.append(open, foot);
  return c;
}
const roomCard = (r) =>
  card(r.title, `${r.price} ${r.token}, ${isUpcoming(r) || isLive(r) ? untilText(r.startsAt, last.now) : fmtTime(r.startsAt)}`, (from) => openRoom(r, from), {
    badge: badgeFor(r),
    quick: canEnter(r) ? enterButton(r, "btn accent small quick") : canBuy(r) ? buyButton(r, "btn main small quick") : null,
  });

function row(id, title, cards, emptyText) {
  const sec = el("section", "row");
  sec.id = `row-${id}`;
  sec.append(el("h2", null, title));
  $("#rows").append(sec);
  if (!cards.length) {
    sec.append(el("p", "hint", emptyText));
    return;
  }
  const sw = el("div", "swiper");
  const wrap = el("div", "swiper-wrapper");
  wrap.append(...cards);
  const prev = button("‹", "arrow prev", () => {});
  const next = button("›", "arrow next", () => {});
  sw.append(wrap, prev, next);
  sec.append(sw);
  swipers.push(
    new Swiper(sw, {
      slidesPerView: "auto",
      slidesPerGroupAuto: true,
      spaceBetween: 8,
      speed: reduceMotion ? 0 : 550,
      freeMode: { enabled: true, sticky: false },
      mousewheel: { forceToAxis: true },
      keyboard: { enabled: true, onlyInViewport: true },
      navigation: { prevEl: prev, nextEl: next, addIcons: false },
      a11y: { prevSlideMessage: t("prev"), nextSlideMessage: t("next") },
      watchOverflow: true,
    }),
  );
}

function renderBillboard(live, upcoming) {
  const bb = $("#billboard");
  bb.hidden = !me;
  if (!me) return;
  const r = live.find((x) => canEnter(x) || canBuy(x)) || upcoming.find(canBuy) || upcoming[0];
  const title = r ? r.title : t("film_moon");
  const text = el("div", "bb-text");
  const acts = el("div", "acts");
  text.append(el("h1", null, title));
  if (r) {
    text.append(el("p", "when", `${fmtTime(r.startsAt)}, ${untilText(r.startsAt, last.now)}`));
    text.append(el("p", "bb-price", `${r.price} ${r.token}`));
    if (canEnter(r)) acts.append(enterButton(r, "btn main big"));
    else if (canBuy(r)) acts.append(buyButton(r, "btn main big"));
    acts.append(button(t("details"), "btn big", () => openRoom(r)));
  } else {
    text.append(el("p", "lead", t("bb_empty_p")));
    acts.append(button(t("idea_btn"), "btn main big", () => openCreate(title)));
  }
  text.append(acts);
  bb.replaceChildren(artFor(title), text);
}

function render() {
  for (const s of swipers) s.destroy(true, false);
  swipers = [];
  $("#rows").replaceChildren();
  const open = last.rooms.filter((r) => !r.closed);
  const upcoming = open.filter(isUpcoming).sort((a, b) => a.startsAt - b.startsAt);
  // İptal edilen oda, iadesini alana kadar bilet sahibinde görünür.
  const tickets = last.rooms.filter((r) => r.hasTicket && (r.cancelled || isUpcoming(r) || isLive(r)) && !(r.closed && r.isHost));
  const mine = open.filter((r) => r.isHost && !r.cancelled);
  const live = open.filter(isLive).sort((a, b) => b.startsAt - a.startsAt);
  const past = open.filter((r) => !r.cancelled && !isUpcoming(r) && !isLive(r));
  renderBillboard(live, upcoming);
  $("#nav-tickets").hidden = !tickets.length;
  if (live.length) row("live", t("row_live"), live.map(roomCard));
  if (tickets.length) row("tickets", t("row_tickets"), tickets.map(roomCard));
  row("upcoming", t("row_upcoming"), upcoming.map(roomCard), t("upcoming_empty"));
  if (mine.length) row("mine", t("row_mine"), mine.map(roomCard));
  row("ideas", t("row_ideas"), FILMS.map((f) => card(t(`film_${f}`), String(YEARS[f]), (from) => openIdea(f, from))));
  if (past.length) row("past", t("row_past"), past.map(roomCard));
}

function renderWall() {
  const wall = $("#wall");
  wall.replaceChildren();
  for (let i = 0; i < 24; i++) {
    const f = FILMS[(i * 3 + Math.floor(i / 8)) % FILMS.length];
    const p = el("span", "poster");
    p.append(poster(f, f));
    wall.append(p);
  }
}

async function refresh() {
  try {
    const s = await api(me ? `/api/state?wallet=${encodeURIComponent(me.address)}` : "/api/state");
    for (const r of s.rooms) if (closedHere.has(r.id)) r.closed = true;
    for (const r of s.rooms) r.title ||= t("room_n", { n: r.id });
    last = s;
    if (me) {
      $("#bal-usdc").textContent = $("#wallet-chip").textContent = s.balances.USDC;
      $("#bal-eurc").textContent = s.balances.EURC;
    }
  } catch (e) {
    toast(e.message, "err");
    last ||= { rooms: [], balances: {}, now: Math.floor(Date.now() / 1000) };
  }
  render();
}

// ---------- olaylar ----------
// Cüzdan kurulurken (10-15 sn) ikinci basış yeni bir passkey açmasın.
async function once(fn) {
  if (busy) return;
  busy = true;
  document.body.classList.add("busy");
  try {
    await fn();
  } finally {
    busy = false;
    document.body.classList.remove("busy");
  }
}

async function doRegister() {
  try {
    toast(t("creating_pk"), "info", true);
    me = await register();
    localStorage.setItem(STORE, JSON.stringify(me));
    pendingRoom = null;
    closeDialogs();
    await showApp();
    openDialog("#wallet"); // ilk iş: deneme USDC'si almak
    toast(t("account_ready"), "ok");
  } catch (e) {
    toast(friendlyPasskeyError(e), "err");
  }
}

async function doLogin() {
  try {
    me = await login();
    localStorage.setItem(STORE, JSON.stringify(me));
    closeDialogs();
    await showApp();
    const r = last.rooms.find((x) => x.id === pendingRoom);
    pendingRoom = null;
    if (r) openRoom(r);
  } catch (e) {
    toast(friendlyPasskeyError(e), "err");
  }
}

function wire() {
  const noPk = !window.PublicKeyCredential;
  if (noPk) $("#no-passkey").hidden = false;
  for (const [sel, fn] of [["[data-register]", doRegister], ["[data-login]", doLogin]])
    for (const b of document.querySelectorAll(sel)) {
      b.disabled = noPk;
      b.addEventListener("click", () => once(fn));
    }
  for (const b of document.querySelectorAll("[data-create]")) b.addEventListener("click", () => openCreate());
  for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());
  // Pencerenin dışına tıklayınca kapanır.
  for (const d of document.querySelectorAll("dialog")) d.addEventListener("click", (e) => e.target === d && d.close());

  const top = $("#top");
  const onScroll = () => top.classList.toggle("solid", scrollY > 20);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // Sekmeye geri dönünce odalar ve bakiye tazelenir.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !busy && !document.querySelector("dialog[open]")) refresh();
  });

  $("#wallet-open").addEventListener("click", () => openDialog("#wallet"));
  $("#logout").addEventListener("click", () => {
    localStorage.removeItem(STORE);
    me = null;
    closeDialogs();
    showWelcome();
  });

  $("#copy").addEventListener("click", async () => {
    await navigator.clipboard.writeText(me.address);
    $("#copy").textContent = t("copied");
    setTimeout(() => ($("#copy").textContent = t("copy")), 1500);
  });

  $("#faucet").addEventListener("click", async () => {
    const b = $("#faucet");
    b.disabled = true;
    try {
      toast(t("faucet_sending"), "info", true);
      const r = await api("/api/faucet", { wallet: me.address });
      toast(t("faucet_done", { n: r.amount }), "ok");
      await refresh();
    } catch (e) {
      toast(e.message, "err");
    } finally {
      b.disabled = false;
    }
  });

  $("#create-form").title.addEventListener("input", previewCreate);
  $("#create-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    act(
      "create_room",
      {
        title: f.title.value,
        video: f.video.value.trim(),
        price: f.price.value.replace(",", "."),
        token: f.token.value,
        maxSeats: Number(f.seats.value || 0),
        startsAt: Math.floor(new Date(f.startsAt.value).getTime() / 1000),
      },
      (r) => t("room_created", { n: r.value }),
    ).then((ok) => ok && (f.video.value = ""));
  });

  $("#tip-form").addEventListener("submit", (e) => {
    if (e.submitter?.value !== "ok" || !tipRoom) return;
    const f = e.target;
    act(
      "tip",
      { roomId: tipRoom.id, token: f.token.value, amount: f.amount.value.replace(",", ".") },
      () => t("tip_done"),
    );
  });
}

async function start() {
  applyStatic();
  renderWall();
  const sel = $("#lang");
  sel.value = getLang();
  sel.addEventListener("change", () => {
    setLang(sel.value);
    if (last) render();
  });
  wire();
  me = savedWallet();
  await (me ? showApp() : showWelcome());
  // Davet bağlantısı: /?oda=5 o odanın penceresini açar.
  const invited = last.rooms.find((x) => x.id === Number(new URLSearchParams(location.search).get("oda")));
  if (invited) openRoom(invited);
  try {
    cfg = await api("/api/config");
    $("#vault-link").href = `https://stellar.expert/explorer/testnet/contract/${cfg.vault}`;
    $("#vault-link").hidden = false;
  } catch (e) {
    toast(e.message, "err");
  }
}

start();
