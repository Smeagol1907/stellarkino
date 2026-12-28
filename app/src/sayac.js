// Günlük kotalar. Her kota anahtarı için ayrı bir Durable Object çalışır:
// istekler tek bir yerde sırayla sayıldığı için aynı anda gelen yüzlerce istek
// sınırı aşamaz (KV'de "oku, sonra yaz" arasında bu mümkündü).
const GUN_MS = 86_400_000;

export class Sayac {
  constructor(ctx) {
    this.ctx = ctx;
    this.n = 0;
    ctx.blockConcurrencyWhile(async () => {
      this.n = (await ctx.storage.get("n")) || 0;
    });
  }

  // Yalnızca Worker ulaşır. /al: hak varsa bir tane düşer. /birak: geri verir.
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/birak") {
      this.n = Math.max(0, this.n - 1);
      await this.ctx.storage.put("n", this.n);
      return new Response(null, { status: 204 });
    }
    if (url.pathname !== "/al") return new Response(null, { status: 404 });
    if (this.n >= Number(url.searchParams.get("limit"))) return new Response(null, { status: 429 });
    this.n++; // araya başka istek girmeden artar
    await this.ctx.storage.put("n", this.n);
    if (url.searchParams.get("kalici") !== "1") await this.ctx.storage.setAlarm(Date.now() + 2 * GUN_MS);
    return new Response(null, { status: 200 });
  }

  // Günlük sayaçlar kendini siler.
  async alarm() {
    this.n = 0;
    await this.ctx.storage.deleteAll();
  }
}

const gun = () => new Date().toISOString().slice(0, 10);

function sayac(env, anahtar) {
  return env.SAYAC.get(env.SAYAC.idFromName(anahtar));
}

// kotalar: [{ ad, limit, kalici?, hata }]. Hepsinden birer hak alır, sonra isi çalıştırır.
// İş ağa hiçbir şey göndermeden biterse haklar geri verilir.
export async function kotayla(env, kotalar, is) {
  const alinan = [];
  const geriVer = () =>
    Promise.all(alinan.map((s) => s.fetch("https://sayac/birak", { method: "POST" }).catch(() => {})));
  for (const k of kotalar) {
    const s = sayac(env, k.kalici ? k.ad : `${k.ad}:${gun()}`);
    const r = await s.fetch(`https://sayac/al?limit=${k.limit}${k.kalici ? "&kalici=1" : ""}`, { method: "POST" });
    if (r.status !== 200) {
      await geriVer();
      throw k.hata();
    }
    alinan.push(s);
  }
  try {
    return await is();
  } catch (e) {
    if (!e?.gonderildi) await geriVer();
    throw e;
  }
}

// Bir IPv6 kullanıcısının elinde milyarlarca adres vardır: sınırlar /64 ağına uygulanır.
export function ipAnahtari(ip) {
  if (!ip.includes(":")) return ip;
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1];
  const [bas, son = null] = ip.toLowerCase().split("::");
  const a = bas ? bas.split(":") : [];
  const b = son ? son.split(":") : [];
  const tam = son === null ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return `${tam.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
