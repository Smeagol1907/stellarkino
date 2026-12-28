# StellarKino

**Sell tickets to an online movie night on Stellar. No wallet extension, no seed phrase: viewers sign in and pay with a passkey.**

- Live site: https://stellarkino.kinoagent.xyz (Stellar testnet, in English, Turkish, German and French)
- Demo video (2 minutes): https://youtu.be/lT-xFzsE2As
- Built for Stellar Hacks: Full Orbit

## What it does

A host opens a room, sets a price in USDC or EURC and picks a YouTube video. Viewers buy a ticket with a fingerprint or face scan, then enter the room, where everyone watches in sync and chats.

1. **Create a room.** Price, currency, showtime, optional seat limit.
2. **Buy a ticket.** The money waits in a Soroban contract until the show starts.
3. **Change your mind.** Before the show, or if the host cancels, the viewer gets the full amount back.
4. **Watch together.** The server checks the ticket on chain before letting anyone in. The film starts by itself at showtime. When the host pauses or seeks, everyone follows.
5. **Get paid.** After the show starts, the host withdraws the earnings. The platform fee is 2.5%. Tips go straight to the host.

The site pays every network fee, so users never need XLM.

## Who it is for

People who run small online screenings: film clubs, streamers, teachers, friends in different countries. They can charge a few dollars, and their audience does not need to know what a wallet is. Refunds are enforced by the contract, so viewers do not have to trust the host.

## Try it in two minutes

1. Open the live site in Chrome, Safari or Edge and choose **Sign up with a passkey**.
2. Choose **Get 20 test USDC**.
3. Pick a room under **Showing now** and buy a ticket. If there is none, choose a classic film and host it yourself, with showtime a few minutes from now.
4. Choose **Enter the room**.

If you want to use your phone, open the site on the phone itself.

## Verify on Stellar testnet

| What | Address |
| --- | --- |
| Ticket vault | [`CB6K3KUQUFDT45Q3Z2C23KI5XWYEDKJQKUD7Q7OBIFUUO7Y2NL2YW5PB`](https://stellar.expert/explorer/testnet/contract/CB6K3KUQUFDT45Q3Z2C23KI5XWYEDKJQKUD7Q7OBIFUUO7Y2NL2YW5PB) |
| Wallet factory | [`CBVIFNDZZATSHAM5OS3UCX3DE2CIRUNSYH4IYQ7UIEFQAXEUMPHQGRQ6`](https://stellar.expert/explorer/testnet/contract/CBVIFNDZZATSHAM5OS3UCX3DE2CIRUNSYH4IYQ7UIEFQAXEUMPHQGRQ6) |
| Passkey wallet code (wasm hash) | `a861bb08db94dc1c4880d45274a8b8dc147a9205c996d99312eb784791589371` |
| USDC (Circle testnet, SAC) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| EURC (Circle testnet, SAC) | `CCUUDM434BMZMYWYDITHFXHDMIVTGGD6T2I5UKNX5BSLXLW7HVR4MCGZ` |

## How it works

```
Browser (passkey)  ->  Cloudflare Worker  ->  Soroban
  signs a hash          simulates, checks,      passkey_wallet: verifies the secp256r1 signature
                        pays the fee            ticket_vault:   escrow, refunds, payouts, tips
                             |
                       Durable Object: one watch room (video clock, chat)
```

| Part | Folder | Role |
| --- | --- | --- |
| `ticket_vault` | `contracts/ticket_vault` | Rooms, escrow, refunds, withdrawals, tips |
| `passkey_wallet` | `contracts/passkey_wallet` | Smart account. `__check_auth` verifies the WebAuthn signature and that the challenge is exactly the transaction hash |
| `wallet_factory` | `contracts/wallet_factory` | One predictable wallet address per passkey |
| Server | `app/src/worker.js` | Prepares transactions, checks what they authorize, attaches the passkey signature, sponsors the fee |
| Watch room | `app/src/salon.js` | Synced playback, chat, reactions, ticket checks |
| Site | `app/public` | Plain JavaScript, no framework, no build step |

**Tickets and refunds in the watch room.** Refunds stay open until showtime, so the room does not reveal the video before then. When the show starts, the room reads every ticket from the chain again and removes anyone who took a refund. One ticket works on one screen at a time.

### Contract functions

| Function | Caller | What it does |
| --- | --- | --- |
| `create_room(host, token, price, starts_at, max_seats)` | Host | Opens a room, returns its number |
| `buy_ticket(viewer, room_id)` | Viewer | Pays into escrow |
| `buy_ticket_for(payer, viewer, room_id)` | Payer | Buys a ticket for someone else |
| `refund(viewer, room_id)` | Ticket holder | Full refund before the show or after a cancellation |
| `cancel_room(room_id)` | Host | Cancels and opens refunds |
| `withdraw(room_id)` | Host | Pays out after the show starts |
| `tip(from, room_id, token, amount)` | Anyone | Sends a tip directly to the host |

## How to run

The code comments and helper scripts are in Turkish. All commands below work on macOS, Linux and Windows.

### Tests

```
cargo test                               # 49 contract tests
cd app && npm install && npm test        # 39 JavaScript tests, needs Node.js 22.19 or newer
```

### Run the site locally against the deployed testnet contracts

Create `app/.dev.vars`. The first value is any funded **testnet** account, it pays the fees. The second is any random text of 32 characters or more.

```
SPONSOR_SECRET=S...
HMAC_KEY=...
```

Then start it:

```
cd app
npm install
npm run dev
```

Open http://localhost:8787. The test USDC button needs USDC in the sponsor account, everything else works without it.

### Deploy your own copy

```
scripts/kontrat-kur.sh    # ticket vault and allowed tokens
scripts/site-kur.sh       # wallet code, factory, sponsor account, Cloudflare deploy
```

You need the [Stellar CLI](https://developers.stellar.org/docs/tools/cli), Node.js 22.19 or newer and a Cloudflare account. Set `VAULT_ID`, the KV id and `routes` in `app/wrangler.toml` to your own values between the two steps. On Windows use the `.bat` files with the same names. The prebuilt contracts are in `dist`, so you do not need Rust to deploy.

## Honest status

Working on testnet:

- Passkey accounts, rooms, tickets, refunds, cancellations, withdrawals and tips
- Watch rooms with synced YouTube playback, chat and reactions

Not done yet:

- **Tickets from other chains.** `buy_ticket_for` lets a relayer turn USDC that arrives over CCTP into a ticket, but no relayer exists yet.
- **Account recovery.** A lost passkey means a lost wallet. There is no second signer.
- **Audit.** The contracts have had no independent review. Do not use them with real money.
- **Videos.** Only YouTube videos that allow embedding. StellarKino does not host video.

### What was built during the hackathon

StellarKino grew out of the author's earlier watch party projects. The watch room (`app/src/salon.js`, `app/public/oda.js`) adapts the room, chat and sync code from one of them, Kino Party. New for this hackathon: all three Soroban contracts, passkey accounts, fee sponsorship, escrow and refunds, on-chain ticket checks, automatic showtime and the whole site.

## Security

See [SECURITY.md](SECURITY.md).

## Disclaimer and privacy

- StellarKino is an experimental product made for a hackathon. It runs only on the Stellar testnet. The USDC and EURC here are test money with no real value. Do not send real money to your wallet.
- The service is provided as is, without any warranty. The contracts have not been independently audited. The site, rooms and testnet records can disappear without notice. If you lose your passkey, you lose access to your wallet.
- Videos stay on YouTube and play in YouTube's player, StellarKino does not host video. The host is responsible for having the right to show the video and to sell tickets for it. People are responsible for what they write in the chat.
- What we store: the public key of your passkey, room titles, and the watch room chat while the room is running. Your IP address is used for daily limits and in server logs to prevent abuse. Your wallet address and transactions are public on the Stellar network. Your fingerprint or face never reaches us, it stays on your device.
- StellarKino is an independent project. It is not affiliated with the Stellar Development Foundation, Circle or YouTube. Nothing here is investment advice. Questions and removal requests: smeagol@kinoagent.xyz

## License

MIT. Third-party parts: [Swiper](https://github.com/nolimits4web/swiper) (MIT) and Figtree (OFL), with their licenses next to the files. The posters are original drawings made in code (`app/public/posters.js`).
