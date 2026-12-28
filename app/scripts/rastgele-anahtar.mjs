// HMAC_KEY için 32 baytlık rastgele değer üretir; yalnızca boruya yazar.
import { randomBytes } from "node:crypto";
process.stdout.write(randomBytes(32).toString("base64"));
