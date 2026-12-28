#!/usr/bin/env bash
# StellarKino: passkey cüzdanı, fabrika ve site kurulumu (sadece testnet).
# Gizli anahtarlar ekrana yazılmaz. Gerekenler: stellar CLI, Node.js.
set -euo pipefail
cd "$(dirname "$0")/.."
NET=testnet
KEY=stellarkino-deployer
SPONSOR=stellarkino-sponsor
USDC_LINE=USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5

if stellar keys address "$KEY" >/dev/null 2>&1; then stellar keys fund "$KEY" --network $NET; else stellar keys generate "$KEY" --network $NET --fund; fi
WALLET_HASH=$(stellar contract upload --wasm dist/stellarkino_passkey_wallet.wasm --source "$KEY" --network $NET)
echo "Cuzdan kodu ozeti: $WALLET_HASH"
FACTORY=$(stellar contract deploy --wasm dist/stellarkino_wallet_factory.wasm --source "$KEY" --network $NET --alias stellarkino_factory -- --wallet_wasm "$WALLET_HASH")
echo "Fabrika ID: $FACTORY"

if stellar keys address "$SPONSOR" >/dev/null 2>&1; then stellar keys fund "$SPONSOR" --network $NET; else stellar keys generate "$SPONSOR" --network $NET --fund; fi
SPONSOR_ADDR=$(stellar keys address "$SPONSOR")
stellar tx new change-trust --source "$SPONSOR" --line "$USDC_LINE" --network $NET >/dev/null || echo "USDC izni zaten var olabilir, devam."

node app/scripts/fabrika-yaz.mjs "$FACTORY"
cd app
npm install --no-audit --no-fund
npx wrangler login
npx wrangler deploy
stellar keys secret "$SPONSOR" | npx wrangler secret put SPONSOR_SECRET
node scripts/rastgele-anahtar.mjs | npx wrangler secret put HMAC_KEY
cd ..
mkdir -p deploy
printf 'wallet_wasm_hash=%s\nfactory_contract_id=%s\nsponsor_address=%s\n' "$WALLET_HASH" "$FACTORY" "$SPONSOR_ADDR" >> deploy/testnet.txt
echo "Bitti. Sponsor icin testnet USDC: https://faucet.circle.com (Stellar Testnet, $SPONSOR_ADDR)"
