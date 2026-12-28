// wrangler.toml içindeki FACTORY_ID değerini verilen adresle değiştirir.
import { readFileSync, writeFileSync } from "node:fs";
const id = process.argv[2] || "";
if (!/^C[A-Z2-7]{55}$/.test(id)) {
  console.error("Gecersiz fabrika adresi: " + id);
  process.exit(1);
}
const f = new URL("../wrangler.toml", import.meta.url);
const s = readFileSync(f, "utf8").replace(/FACTORY_ID = ".*"/, `FACTORY_ID = "${id}"`);
writeFileSync(f, s);
console.log("wrangler.toml guncellendi: FACTORY_ID = " + id);
