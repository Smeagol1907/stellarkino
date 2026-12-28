#!/usr/bin/env bash
# StellarKino bilet kasasi: testnet kurulumu (macOS / Linux).
# SADECE testnet. Yeni, bos bir deneme anahtari kullanir; gercek cuzdan yok.
set -euo pipefail
cd "$(dirname "$0")/.."
NET=testnet
KEY=stellarkino-deployer
FEE_BPS=250

stellar keys address "$KEY" >/dev/null 2>&1 \
  && stellar keys fund "$KEY" --network "$NET" \
  || stellar keys generate "$KEY" --network "$NET" --fund
ADMIN=$(stellar keys address "$KEY")

test -f dist/stellarkino_ticket_vault.wasm
VAULT=$(stellar contract deploy \
  --wasm dist/stellarkino_ticket_vault.wasm \
  --source "$KEY" --network "$NET" --alias stellarkino_vault \
  -- --admin "$ADMIN" --treasury "$ADMIN" --fee_bps "$FEE_BPS")

USDC=$(stellar contract id asset --asset USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --network "$NET")
EURC=$(stellar contract id asset --asset EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO --network "$NET")
for T in "$USDC" "$EURC"; do
  stellar contract invoke --id "$VAULT" --source "$KEY" --network "$NET" -- \
    set_token_allowed --token "$T" --allowed true
done

# Platform payi hazineye gider, hazine bu paralari kabul etmeli (guven hatti).
for LINE in USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 EURC:GB3Q6QDZYTHWT7E5PVS3W7FUT5GVAFC5KSZFFLPU25GO7VTC3NM2ZTVO; do
  stellar tx new change-trust --source "$KEY" --line "$LINE" --network "$NET"
done

mkdir -p deploy
printf 'network=testnet\nvault_contract_id=%s\nadmin=%s\nusdc_sac=%s\neurc_sac=%s\nfee_bps=%s\n' \
  "$VAULT" "$ADMIN" "$USDC" "$EURC" "$FEE_BPS" | tee deploy/testnet.txt
echo "https://stellar.expert/explorer/testnet/contract/$VAULT"
