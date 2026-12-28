// Sitenin deneme USDC kasasını doldurur: sponsor hesabındaki test XLM'inin bir
// kısmını testnet borsasında USDC'ye çevirir. Yalnızca testnet'te çalışır.
// Sponsor anahtarı standart girdiden okunur, ekrana ya da dosyaya yazılmaz.
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const TARGETS = ["2000", "1000", "300"]; // sığmazsa daha azını dener
const MAX_XLM = "3000";

export function buildSwap(account, amount) {
  return new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * 10), networkPassphrase: Networks.TESTNET })
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(), sendMax: MAX_XLM, destination: account.accountId(), destAsset: USDC, destAmount: amount, path: [],
      }),
    )
    .setTimeout(120)
    .build();
}

async function main() {
  let input = "";
  for await (const part of process.stdin) input += part;
  const secret = input.match(/S[A-Z2-7]{55}/)?.[0];
  if (!secret) throw new Error("Sponsor anahtari okunamadi.");
  const key = Keypair.fromSecret(secret);
  const server = new Horizon.Server("https://horizon-testnet.stellar.org");
  let done = false;
  for (const amount of TARGETS) {
    const tx = buildSwap(await server.loadAccount(key.publicKey()), amount);
    tx.sign(key);
    try {
      await server.submitTransaction(tx);
      done = true;
      break;
    } catch (e) {
      const codes = e?.response?.data?.extras?.result_codes;
      console.log(`${amount} USDC olmadi: ${JSON.stringify(codes || e.message)}`);
    }
  }
  const acc = await server.loadAccount(key.publicKey());
  for (const b of acc.balances) console.log(`${b.asset_code || "XLM"}: ${b.balance}`);
  if (!done) process.exitCode = 1;
}

if (process.argv[2] === "calistir") {
  main().catch((e) => {
    console.log("Hata:", e.message);
    process.exitCode = 1;
  });
}
