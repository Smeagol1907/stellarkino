// İzleme odası: her bilet odası için bir Durable Object.
// Herkes aynı videoyu aynı anda görür, sohbet eder. İçeri yalnızca zincirde
// bileti olanlar ve oda sahibi girer.
//
// Kural: gösterim başlayana kadar iade açık olduğu için video o ana kadar
// kimseye (sahibi hariç) verilmez. Başlayınca içeridekilerin bileti zincirden
// yeniden kontrol edilir, iade edenler çıkarılır. Böylece "bilet al, gir, iade
// al, bedava izle" yolu kapalıdır.
import { LIVE_SEC, cfg, cleanText, parseYouTubeId, readAccess, unseal } from "./erisim.js";

const MAX_SOCKETS = 120; // içerideki izleyiciler
const MAX_WAITING = 60; // bilet kontrolü bekleyenler
const CHAT_KEEP = 80;
const MAX_MSG_CHARS = 4096;
const OPEN_DELAY_MS = 10_000; // ledger saati birkaç saniye geriden gelir; iade kesin kapansın
export const REACTIONS = ["❤️", "😂", "😮", "😢", "👏", "🔥", "🍿", "🎉"];

export class Salon {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.limits = new Map();
    ctx.blockConcurrencyWhile(async () => {
      const m = await ctx.storage.get(["meta", "state", "chat", "banned"]);
      this.meta = m.get("meta") || null; // { roomId, startsAt, opened }
      this.state = m.get("state") || { videoId: null };
      this.chat = m.get("chat") || [];
      this.banned = new Set(m.get("banned") || []);
    });
  }

  // Bu adreslere yalnızca Worker ulaşır, dışarıdan gelen yol buraya aktarılmaz.
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/video") {
      const { videoId, roomId, startsAt } = await request.json();
      await this.setMeta(roomId, startsAt);
      await this.setVideo(videoId);
      return new Response(null, { status: 204 });
    }
    if (path !== "/ws") return new Response(null, { status: 404 });

    const now = Date.now();
    // Bilet göstermemiş bağlantılar içerideki yerleri dolduramaz: ayrı sayılır,
    // fazlası en eskisinden başlayarak kapatılır.
    const waiting = [];
    let inside = 0;
    for (const s of this.ctx.getWebSockets()) {
      const a = s.deserializeAttachment();
      if (a?.role === "host" || a?.role === "viewer") inside++;
      else if (a?.role === "pending") {
        if (now - a.joined > 20_000) drop(s, a, 4000, "hello_timeout");
        else waiting.push([s, a]);
      }
    }
    if (inside >= MAX_SOCKETS) return new Response(null, { status: 503 });
    waiting.sort((x, y) => x[1].joined - y[1].joined);
    while (waiting.length >= MAX_WAITING) drop(...waiting.shift(), 4006, "try_again");
    const [client, sock] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(sock);
    sock.serializeAttachment({ cid: crypto.randomUUID().slice(0, 8), role: "pending", joined: now, roomId: Number(request.headers.get("x-oda")) });
    return new Response(null, { status: 101, webSocket: client });
  }

  async setMeta(roomId, startsAt) {
    if (this.meta?.startsAt === startsAt) return;
    this.meta = { roomId, startsAt, opened: false };
    await this.ctx.storage.put("meta", this.meta);
    await this.ctx.storage.setAlarm(Math.max(Date.now() + 1000, startsAt * 1000 + OPEN_DELAY_MS));
  }

  // Film gösterim saatinde (ya da video sonradan seçildiyse hemen) kendiliğinden
  // başlar: auto. Sahibi durdurunca veya sarınca kontrol ona geçer.
  async setVideo(videoId) {
    const at = Math.max(Date.now(), this.meta.startsAt * 1000 + OPEN_DELAY_MS);
    this.state = { videoId, playing: true, time: 0, at, auto: true };
    await this.ctx.storage.put("state", this.state);
  }

  stateFor(role) {
    const now = Date.now();
    if (!this.meta.opened && role !== "host") return { waiting: true, startsAt: this.meta.startsAt, now };
    return { ...this.state, waiting: !this.meta.opened, startsAt: this.meta.startsAt, now };
  }

  members() {
    const out = [];
    for (const s of this.ctx.getWebSockets()) {
      const a = s.deserializeAttachment();
      if (a && (a.role === "host" || a.role === "viewer")) out.push([s, a]);
    }
    return out;
  }

  viewers(except) {
    return this.members().filter(([s]) => s !== except).map(([, a]) => ({ cid: a.cid, name: a.name, tag: a.tag, role: a.role }));
  }

  broadcast(msg, except) {
    for (const [s] of this.members()) if (s !== except) send(s, msg);
  }

  broadcastState(except, extra = {}) {
    for (const [s, a] of this.members()) if (s !== except) send(s, { type: "state", state: this.stateFor(a.role), ...extra });
  }

  allow(who, kind, limit, windowMs) {
    const key = `${who}:${kind}`;
    const now = Date.now();
    let b = this.limits.get(key);
    if (!b || b.reset <= now) this.limits.set(key, (b = { n: 0, reset: now + windowMs }));
    if (this.limits.size > 3000) for (const [k, v] of this.limits) if (v.reset <= now) this.limits.delete(k);
    return ++b.n <= limit;
  }

  // Gösterim başlıyor: içeridekilerin bileti hâlâ duruyor mu?
  async openShow() {
    const inside = this.members();
    if (inside.length) {
      const access = await readAccess(cfg(this.env), this.meta.roomId, [...new Set(inside.map(([, a]) => a.wallet))]);
      for (const [s, a] of inside) if (!access?.roles.has(a.wallet)) drop(s, a, 4003, "no_ticket");
    }
    this.meta.opened = true;
    await this.ctx.storage.put("meta", this.meta);
    this.broadcastState();
  }

  async alarm() {
    if (!this.meta) return;
    const end = (this.meta.startsAt + LIVE_SEC) * 1000;
    if (Date.now() >= end) {
      for (const [s, a] of this.members()) drop(s, a, 4004, "ended");
      await this.ctx.storage.deleteAll();
      this.meta = null;
      this.state = { videoId: null };
      this.chat = [];
      this.banned = new Set();
      return;
    }
    if (!this.meta.opened) await this.openShow(); // hata olursa alarm yeniden denenir
    await this.ctx.storage.setAlarm(end);
  }

  async hello(ws, a, msg) {
    let pass;
    try {
      pass = await unseal(this.env, msg.pass, "oda");
    } catch {
      return close(ws, 4005, "bad_pass");
    }
    if (pass.roomId !== a.roomId) return close(ws, 4005, "bad_pass");
    if (this.banned.has(pass.wallet)) return close(ws, 4001, "kicked");
    const access = await readAccess(cfg(this.env), a.roomId, [pass.wallet]);
    const role = access?.roles.get(pass.wallet);
    if (!role) return close(ws, 4003, "no_ticket");
    if (Date.now() >= (access.startsAt + LIVE_SEC) * 1000) return close(ws, 4004, "ended");
    await this.setMeta(a.roomId, access.startsAt);
    // Bir bilet bir ekran: aynı cüzdanın eski bağlantısı kapanır.
    for (const [s, b] of this.members()) if (b.wallet === pass.wallet) drop(s, b, 4002, "opened_elsewhere");

    Object.assign(a, { role, wallet: pass.wallet, tag: pass.wallet.slice(-4), name: cleanText(msg.name, 24) });
    ws.serializeAttachment(a);
    if (!this.meta.opened && Date.now() >= this.meta.startsAt * 1000 + OPEN_DELAY_MS) await this.openShow();
    send(ws, {
      type: "welcome",
      you: { cid: a.cid, role },
      room: { id: a.roomId, title: cleanText((await this.env.WALLETS.get(`room:${a.roomId}`)) || "", 80), host: access.host },
      state: this.stateFor(role),
      chat: this.chat,
      viewers: this.viewers(),
      reactions: REACTIONS,
    });
    this.broadcast({ type: "presence", viewers: this.viewers() }, ws);
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string" || raw.length > MAX_MSG_CHARS) return close(ws, 1009, "too_big");
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const a = ws.deserializeAttachment();
    if (!a || !msg || typeof msg.type !== "string") return;
    if (a.role === "pending") {
      if (msg.type !== "hello") return close(ws, 4000, "hello_first");
      a.role = "checking"; // aynı bağlantı iki kez hello gönderemesin
      ws.serializeAttachment(a);
      try {
        return await this.hello(ws, a, msg);
      } catch (e) {
        console.log(JSON.stringify({ evt: "salon_hata", message: String(e?.message || e) }));
        return close(ws, 4006, "try_again");
      }
    }
    if (a.role !== "host" && a.role !== "viewer") return;

    switch (msg.type) {
      case "ping":
        return send(ws, { type: "pong", t: Number(msg.t) || 0, now: Date.now() });
      case "getState":
        if (this.allow(a.wallet, "get", 20, 10_000)) send(ws, { type: "state", state: this.stateFor(a.role) });
        return;
      case "name": {
        if (!this.allow(a.wallet, "name", 5, 60_000)) return;
        a.name = cleanText(msg.name, 24);
        ws.serializeAttachment(a);
        return this.broadcast({ type: "presence", viewers: this.viewers() });
      }
      case "chat": {
        if (!this.allow(a.wallet, "chat", 5, 5000)) return send(ws, { type: "error", error: "slow_down" });
        const text = cleanText(msg.text, 300);
        if (!text) return;
        const item = { name: a.name, tag: a.tag, host: a.role === "host", text, ts: Date.now() };
        this.chat = [...this.chat, item].slice(-CHAT_KEEP);
        await this.ctx.storage.put("chat", this.chat);
        return this.broadcast({ type: "chat", item });
      }
      case "react":
        if (REACTIONS.includes(msg.emoji) && this.allow(a.wallet, "react", 8, 5000)) this.broadcast({ type: "react", emoji: msg.emoji });
        return;
    }
    if (a.role !== "host") return;

    // Buradan sonrası yalnızca oda sahibine açık.
    switch (msg.type) {
      case "sync": {
        const time = Number(msg.time);
        if (!this.meta.opened || !this.state.videoId || !this.allow(a.wallet, "sync", 30, 10_000)) return;
        if (!Number.isFinite(time) || time < 0 || time > 86400) return;
        this.state = { videoId: this.state.videoId, playing: msg.playing === true, time, at: Date.now(), auto: false };
        await this.ctx.storage.put("state", this.state);
        return this.broadcastState(ws);
      }
      case "video": {
        if (!this.allow(a.wallet, "video", 6, 60_000)) return send(ws, { type: "error", error: "slow_down" });
        const id = parseYouTubeId(msg.url);
        if (!id) return send(ws, { type: "error", error: "bad_video" });
        await this.setVideo(id);
        return this.broadcastState(null, { changed: true });
      }
      case "kick": {
        for (const [s, b] of this.members()) {
          if (b.cid !== msg.cid || b.role === "host") continue;
          this.banned.add(b.wallet);
          await this.ctx.storage.put("banned", [...this.banned]);
          drop(s, b, 4001, "kicked");
          console.log(JSON.stringify({ evt: "odadan_cikarma", room: a.roomId, wallet: b.wallet }));
        }
        return this.broadcast({ type: "presence", viewers: this.viewers() });
      }
    }
  }

  async webSocketClose(ws) {
    close(ws, 1000, "bye");
    this.broadcast({ type: "presence", viewers: this.viewers(ws) }, ws);
  }

  async webSocketError(ws) {
    this.broadcast({ type: "presence", viewers: this.viewers(ws) }, ws);
  }
}

function send(ws, msg) {
  try {
    ws.send(JSON.stringify(msg));
  } catch {}
}
function close(ws, code, reason) {
  try {
    ws.close(code, reason);
  } catch {}
}
// Kapanan bağlantı listelerden hemen düşsün.
function drop(ws, a, code, reason) {
  try {
    ws.serializeAttachment({ ...a, role: "gone" });
  } catch {}
  close(ws, code, reason);
}
