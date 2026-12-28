// İzleme odası: bilet kontrolünden sonra herkes aynı videoyu aynı anda izler.
import { t, applyStatic, locale, _dicts } from "./i18n.js";
import { $, api, button, el, friendlyPasskeyError, runAction, savedWallet, signChallenge, toast } from "./common.js";
import { poster, FILMS } from "./posters.js";

const roomId = Number(new URLSearchParams(location.search).get("id"));
const PASS_KEY = `stellarkino.pass.${roomId}`;
const OPEN_DELAY = 10; // sunucu iadeler kesin kapansın diye 10 sn bekler (src/salon.js), sayaç da ona göre
const NAME_KEY = "stellarkino.name";
const EMOJIS = "😀 😂 🤣 😊 😍 🥰 😘 😎 🤔 😮 😱 😢 😭 😡 🥺 😴 👍 👎 👏 🙌 🙏 💪 👀 🤝 ❤️ 🧡 💛 💚 💙 💜 🖤 💔 🔥 ✨ 🎉 🎬 🍿 🎥 🥤 🍕 🌙 ⭐ 💯 ✅ ❌ 😅 🤗 😇".split(" ");

const me = savedWallet();
let ws = null;
let you = null;
let title = "";
let state = null;
let people = [];
let offset = 0; // sunucu saati - bu cihazın saati
let retry = 0;
let stopped = false;
let pendingChat = null;
let timers = [];

const store = {
  get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v ? sessionStorage.setItem(k, v) : sessionStorage.removeItem(k); } catch {} },
};
const isHost = () => you?.role === "host";
const now = () => Date.now() + offset;
const who = (p) => p.name || (p.role === "host" || p.host ? t("oda_host") : t("oda_viewer"));

// ---------- perde örtüsü: bilet, bekleme, hata ----------
const norm = (x) => x.trim().toLowerCase();
function cover(h, p, btn, onClick) {
  $("#cover").hidden = !h;
  if (!h) return;
  const film = FILMS.find((f) => Object.values(_dicts).some((d) => norm(d[`film_${f}`]) === norm(title)));
  $("#cover-art").replaceChildren(poster(title || "StellarKino", film));
  $("#cover-h").textContent = h;
  $("#cover-p").textContent = p || "";
  const b = $("#cover-btn");
  b.hidden = !btn;
  b.textContent = btn || "";
  b.onclick = onClick || null;
}

function gate() {
  if (!Number.isSafeInteger(roomId) || roomId < 1) return stop(t("oda_noticket"), t("oda_back"), "/");
  if (!me) return stop(t("oda_login"), t("oda_go"), `/?oda=${roomId}`);
  cover(t("oda_gate_h"), t("oda_gate"), t("oda_gate_btn"), enter);
}

async function enter() {
  const b = $("#cover-btn");
  b.disabled = true;
  try {
    const p = await api("/api/oda/hazirla", { wallet: me.address, roomId });
    const sig = await signChallenge(me.credId, p.challenge);
    toast(t("oda_checking"), "info", true);
    const r = await api("/api/oda/giris", { token: p.token, credentialId: me.credId, ...sig });
    store.set(PASS_KEY, r.pass);
    $("#toast").hidePopover();
    connect();
  } catch (e) {
    toast(friendlyPasskeyError(e), "err");
  } finally {
    b.disabled = false;
  }
}

function stop(msg, btn = t("oda_go"), href = `/?oda=${roomId}`) {
  stopped = true;
  timers.forEach(clearInterval);
  timers = [];
  destroyPlayer();
  $("#controls").hidden = $("#under").hidden = $("#chat").hidden = $("#video-form").hidden = $("#people").hidden = $("#tap").hidden = true;
  cover(msg, "", btn, () => (location.href = href));
}

// ---------- bağlantı ----------
function connect() {
  const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/oda/${roomId}/ws`);
  ws = sock;
  sock.onopen = () => sock.send(JSON.stringify({ type: "hello", pass: store.get(PASS_KEY), name: localStorage.getItem(NAME_KEY) || "" }));
  sock.onmessage = (e) => ws === sock && onMessage(JSON.parse(e.data));
  sock.onclose = (e) => {
    if (ws !== sock || stopped) return;
    if (e.code === 4001) return stop(t("oda_kicked"), t("oda_back"), "/");
    if (e.code === 4002) return stop(t("oda_elsewhere"));
    if (e.code === 4003) return store.set(PASS_KEY, null), stop(t("oda_noticket"));
    if (e.code === 4004) return stop(t("oda_ended"), t("oda_back"), "/");
    if (e.code === 4005) return store.set(PASS_KEY, null), gate();
    if (retry++ === 0 && you) toast(t("oda_lost"), "info", true);
    setTimeout(connect, Math.min(1000 * 2 ** retry, 15000));
  };
}

function send(msg) {
  if (ws?.readyState === 1) ws.send(JSON.stringify(msg));
}
const ping = () => send({ type: "ping", t: Date.now() });

function onMessage(m) {
  switch (m.type) {
    case "welcome":
      if (retry && you) $("#toast").hidePopover();
      retry = 0;
      you = m.you;
      title = m.room.title || t("room_n", { n: m.room.id });
      $("#title").textContent = title;
      document.title = `${title}, StellarKino`;
      $("#under").hidden = $("#chat").hidden = false;
      $("#video-form").hidden = !isHost();
      $("#tip-open").hidden = isHost();
      $("#reacts").replaceChildren(...m.reactions.map((x) => button(x, "", () => send({ type: "react", emoji: x }))));
      $("#messages").replaceChildren();
      m.chat.forEach(addChat);
      setPeople(m.viewers);
      setState(m.state);
      timers.forEach(clearInterval);
      timers = [setInterval(ping, 20000), setInterval(tick, 1000), setInterval(() => isHost() && !state?.auto && playing() && hostSync(), 5000)];
      ping();
      break;
    case "pong": {
      const rtt = Date.now() - m.t;
      if (rtt >= 0 && rtt < 5000) offset = m.now - (m.t + rtt / 2);
      break;
    }
    case "state":
      setState(m.state);
      if (m.changed) addSys(t("oda_changed"));
      break;
    case "presence": {
      const old = new Set(people.map((p) => p.cid));
      for (const p of m.viewers) if (!old.has(p.cid) && p.cid !== you?.cid) addSys(t("oda_joined", { name: who(p) }));
      setPeople(m.viewers);
      break;
    }
    case "chat":
      addChat(m.item);
      break;
    case "react":
      float(m.emoji);
      break;
    case "error":
      toast(t(m.error === "bad_video" ? "oda_badvideo" : "oda_slow"), "err");
  }
}

// ---------- oynatıcı ----------
let player = null;
let ready = false;
let shownVideo = null;
let quietUntil = 0; // bu ana kadar oynatıcı olayları bizim komutlarımızdandır
let blockedSince = 0;
let ytLoading = null;

function loadYouTube() {
  ytLoading ||= new Promise((ok) => {
    window.onYouTubeIframeAPIReady = ok;
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    document.head.append(s);
  });
  return ytLoading;
}

function destroyPlayer() {
  try { player?.destroy(); } catch {}
  player = null;
  ready = false;
  shownVideo = null;
}

async function showVideo(id) {
  shownVideo = id;
  await loadYouTube();
  if (shownVideo !== id) return;
  if (player) {
    quietUntil = Date.now() + 2500;
    if (ready) player.loadVideoById(id, target());
    return;
  }
  player = new window.YT.Player("player", {
    host: "https://www.youtube-nocookie.com",
    videoId: id,
    playerVars: { playsinline: 1, rel: 0, origin: location.origin },
    events: {
      onReady: () => {
        ready = true;
        if (player.getVideoData?.().video_id !== shownVideo) player.loadVideoById(shownVideo, target());
        follow(true);
      },
      onStateChange: onPlayer,
      onError: () => toast(t("oda_vfail"), "err"),
    },
  });
}

const playing = () => ready && [1, 3].includes(player.getPlayerState());

// Şu an videonun kaçıncı saniyesinde olunmalı. Kendiliğinden başlayan gösterim
// bitince başa döner; süre herkeste aynı olduğu için herkes aynı yerde kalır.
function target() {
  if (!state?.videoId) return 0;
  if (!state.playing) return state.time;
  const s = state.time + Math.max(0, now() - state.at) / 1000;
  const len = ready ? player.getDuration() : 0;
  if (!len) return s;
  return state.auto ? s % len : Math.min(s, len);
}

function follow(force = false) {
  if (!ready || !state?.videoId || state.waiting) return;
  const want = target();
  const have = player.getCurrentTime() || 0;
  if (state.playing) {
    const len = player.getDuration() || 0;
    if (!state.auto && len && want >= len - 1) return; // film bitti
    if (force || Math.abs(have - want) > 1.5) {
      quietUntil = Date.now() + 1500;
      player.seekTo(want, true);
    }
    if (!playing()) {
      quietUntil = Date.now() + 1500;
      player.playVideo();
      blockedSince ||= Date.now();
      // Tarayıcı sesli videoyu kendiliğinden başlatmazsa dokunma ister.
      if (Date.now() - blockedSince > 2500) $("#tap").hidden = false;
    } else blockedSince = 0;
  } else {
    blockedSince = 0;
    $("#tap").hidden = true;
    if (playing()) {
      quietUntil = Date.now() + 1500;
      player.pauseVideo();
    }
    if (force || Math.abs(have - want) > 1) player.seekTo(want, true);
  }
}

function onPlayer(e) {
  if (e.data === 1) {
    $("#tap").hidden = true;
    blockedSince = 0;
  }
  if (!isHost() || !state || state.waiting || Date.now() < quietUntil) return;
  if (state.auto && !(e.data === 2 || (e.data === 1 && Math.abs(player.getCurrentTime() - target()) > 4))) return;
  if ([0, 1, 2].includes(e.data)) hostSync();
}

function hostSync() {
  if (!ready || !state?.videoId || state.waiting) return;
  state = { ...state, auto: false, playing: playing(), time: player.getCurrentTime() || 0, at: now() };
  send({ type: "sync", playing: state.playing, time: state.time });
  showControls();
}

// Sahibin düğmeleri: kendi oynatıcısını ve herkesi aynı anda ayarlar.
function hostSet(play, time) {
  if (!isHost() || !ready || !state?.videoId || state.waiting) return;
  const len = player.getDuration() || 0;
  const to = Math.max(0, len ? Math.min(time, len - 1) : time);
  quietUntil = Date.now() + 1500;
  player.seekTo(to, true);
  play ? player.playVideo() : player.pauseVideo();
  state = { ...state, auto: false, playing: play, time: to, at: now() };
  send({ type: "sync", playing: play, time: to });
  showControls();
}

const clock = (s) => {
  const p = (n) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  return `${h ? `${h}:${p(Math.floor(s / 60) % 60)}` : Math.floor(s / 60)}:${p(Math.floor(s) % 60)}`;
};
let dragging = false;
function showControls() {
  const on = isHost() && ready && !!state?.videoId && !state.waiting;
  $("#controls").hidden = !on;
  if (!on) return;
  $("#c-play").textContent = t(state.playing ? "oda_pause" : "oda_play");
  const len = Math.floor(player.getDuration() || 0);
  const seek = $("#c-seek");
  seek.max = len;
  if (!dragging) seek.value = Math.floor(target());
  $("#c-time").textContent = `${clock(Number(seek.value))} / ${clock(len)}`;
}

function setState(s) {
  offset ||= s.now - Date.now();
  state = s;
  $("#host-hint").textContent = t(s.waiting ? "oda_host_wait" : "oda_host_hint");
  render();
  showControls();
  if (s.videoId && s.videoId !== shownVideo) showVideo(s.videoId);
  else follow(true);
}

// Örtü: bekleme sayacı ya da "video yok"; film varken kapalı.
function render() {
  if (stopped || !state) return;
  if (state.waiting && !(isHost() && state.videoId)) {
    const d = Math.max(0, Math.ceil(state.startsAt + OPEN_DELAY - now() / 1000));
    const p = (n) => String(n).padStart(2, "0");
    const when = d >= 86400
      ? new Date(state.startsAt * 1000).toLocaleString(locale(), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })
      : `${p(Math.floor(d / 3600))}:${p(Math.floor(d / 60) % 60)}:${p(d % 60)}`;
    const h = t("oda_wait", { time: when });
    if ($("#cover").hidden || $("#cover-h").textContent !== h) {
      if ($("#cover").hidden || !$("#cover-btn").hidden || !$("#cover-art").firstChild) cover(h, t(isHost() ? "oda_novideo_host" : "oda_wait_hint"));
      else $("#cover-h").textContent = h;
    }
  } else if (!state.videoId) cover(t("oda_novideo"), isHost() ? t("oda_novideo_host") : "");
  else cover(null);
}

let lastAsk = 0;
function tick() {
  if (!state) return;
  if (state.waiting) {
    render();
    // Sayaç bitti ama sunucudan haber gelmediyse sor.
    if (now() / 1000 > state.startsAt + OPEN_DELAY + 1 && Date.now() - lastAsk > 5000) {
      lastAsk = Date.now();
      send({ type: "getState" });
    }
  } else if (!isHost() || state.auto) follow();
  showControls();
}

// ---------- sohbet ----------
function append(li) {
  const box = $("#messages");
  const bottom = box.scrollHeight - box.scrollTop - box.clientHeight < 90;
  box.append(li);
  while (box.children.length > 150) box.firstChild.remove();
  if (bottom) box.scrollTop = box.scrollHeight;
}
function nameTag(p) {
  const b = el("b", null, `${who(p)} `);
  b.append(el("span", "tag", p.tag));
  return b;
}
function addChat(item) {
  const li = el("li", item.host ? "by-host" : null);
  li.append(nameTag(item), document.createTextNode(item.text));
  append(li);
}
const addSys = (text) => append(el("li", "sys", text));

function float(emoji) {
  const box = $("#floats");
  if (box.children.length > 24) return;
  const s = el("span", null, emoji);
  s.style.left = `${6 + Math.random() * 86}%`;
  box.append(s);
  setTimeout(() => s.remove(), 2700);
}

function setPeople(list) {
  people = list;
  $("#people-btn").textContent = t("oda_viewers", { n: list.length });
  $("#people").replaceChildren(
    ...list.map((p) => {
      const li = el("li");
      const label = nameTag(p);
      if (p.role === "host") label.append(" ", el("span", "badge", t("oda_host")));
      li.append(label);
      if (isHost() && p.role !== "host") li.append(button(t("oda_kick"), "btn small", () => send({ type: "kick", cid: p.cid })));
      return li;
    }),
  );
}

// ---------- olaylar ----------
function wire() {
  $("#share").addEventListener("click", async () => {
    const url = `${location.origin}/?oda=${roomId}`;
    try {
      await navigator.clipboard.writeText(url);
      toast(t("oda_copied"), "ok");
    } catch {
      toast(url);
    }
  });
  $("#tap").addEventListener("click", () => {
    $("#tap").hidden = true;
    follow(true);
  });
  $("#c-play").addEventListener("click", () => hostSet(!state.playing, target()));
  $("#c-back").addEventListener("click", () => hostSet(state.playing, target() - 10));
  $("#c-fwd").addEventListener("click", () => hostSet(state.playing, target() + 10));
  $("#c-restart").addEventListener("click", () => hostSet(true, 0));
  $("#c-seek").addEventListener("input", () => {
    dragging = true;
    showControls();
  });
  $("#c-seek").addEventListener("change", (e) => {
    dragging = false;
    hostSet(state.playing, Number(e.target.value));
  });
  $("#people-btn").addEventListener("click", () => {
    const p = $("#people");
    p.hidden = !p.hidden;
    $("#people-btn").setAttribute("aria-expanded", String(!p.hidden));
  });
  $("#video-form").addEventListener("submit", (e) => {
    e.preventDefault();
    send({ type: "video", url: e.target.url.value });
    e.target.reset();
  });

  const input = $("#chat-form").text;
  for (const x of EMOJIS)
    $("#emojis").append(
      button(x, "", () => {
        const at = input.selectionStart ?? input.value.length;
        input.value = (input.value.slice(0, at) + x + input.value.slice(input.selectionEnd ?? at)).slice(0, 300);
        input.focus();
        input.setSelectionRange(at + x.length, at + x.length);
      }),
    );
  const emojiPanel = (open) => {
    $("#emojis").hidden = !open;
    $("#emoji-btn").setAttribute("aria-expanded", String(open));
  };
  $("#emoji-btn").addEventListener("click", () => emojiPanel($("#emojis").hidden));
  $("#chat-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    emojiPanel(false);
    input.value = "";
    // İlk mesajda ad sorulur.
    if (!localStorage.getItem(NAME_KEY)) {
      pendingChat = text;
      return $("#name-dialog").showModal();
    }
    send({ type: "chat", text });
  });
  $("#name-dialog").addEventListener("close", () => {
    const name = $("#name-form").name.value.trim();
    if (name) {
      localStorage.setItem(NAME_KEY, name);
      send({ type: "name", name });
    }
    if (pendingChat) name ? send({ type: "chat", text: pendingChat }) : (input.value = pendingChat);
    pendingChat = null;
  });

  $("#tip-open").addEventListener("click", () => {
    $("#tip-room").textContent = t("tip_room", { title });
    $("#tip-dialog").showModal();
  });
  $("#tip-form").addEventListener("submit", async (e) => {
    if (e.submitter?.value !== "ok") return;
    const f = e.target;
    const b = $("#tip-open");
    b.disabled = true;
    try {
      await runAction(me, "tip", { roomId, token: f.token.value, amount: f.amount.value.replace(",", ".") });
      toast(t("tip_done"), "ok");
    } catch (err) {
      toast(friendlyPasskeyError(err), "err");
    } finally {
      b.disabled = false;
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && you) {
      ping();
      follow();
    }
  });
}

applyStatic();
wire();
if (me && store.get(PASS_KEY)) connect();
else gate();
