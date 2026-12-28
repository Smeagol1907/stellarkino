// Testler için Durable Object taklidi: depolama gerçekten gecikmeli çalışır.
import { Sayac } from "../src/sayac.js";

const bekle = () => new Promise((r) => setTimeout(r, 2));
export function sahteSayac() {
  const objeler = new Map();
  return {
    objeler,
    idFromName: (n) => n,
    get(n) {
      if (!objeler.has(n)) {
        const d = new Map();
        let hazir = Promise.resolve();
        const ctx = {
          blockConcurrencyWhile: (f) => (hazir = f()),
          storage: {
            get: async (k) => (await bekle(), d.get(k)),
            put: async (k, v) => (await bekle(), void d.set(k, v)),
            setAlarm: async (t) => void (ctx.alarm = t),
            deleteAll: async () => d.clear(),
          },
        };
        const o = new Sayac(ctx);
        objeler.set(n, { ctx, o, fetch: async (u, i) => (await hazir, o.fetch(new Request(u, i))) });
      }
      return objeler.get(n);
    },
  };
}
