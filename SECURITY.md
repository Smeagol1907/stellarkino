# Security

StellarKino runs on Stellar testnet. No real money is involved. This file lists the protections and where each one is tested.

## Contracts

| Protection | Where | Test |
| --- | --- | --- |
| Every payment needs the payer's signature (`require_auth`) | `ticket_vault` | contract tests, `uctan_uca.rs` |
| Only allowed tokens (USDC, EURC) | `ticket_vault` | contract tests |
| Checked arithmetic, state is written before transfers | `ticket_vault` | contract tests |
| A ticket is refunded once, a paid-out room cannot be cancelled | `ticket_vault` | contract tests |
| Passkey signature verified with secp256r1, high-S rejected | `passkey_wallet` | contract tests |
| The challenge must be exactly the transaction hash, the type must be `webauthn.get`, the user-present flag must be set | `passkey_wallet` | contract tests |
| Another passkey, an expired signature or a changed nonce is rejected | `passkey_wallet` | `uctan_uca.rs`, `js_uyumu.rs` |
| The wallet address is derived from the passkey and cannot be taken over | `wallet_factory` | contract tests |

## Server

| Protection | How | Test |
| --- | --- | --- |
| Secrets stay on the server | The sponsor and HMAC keys are Cloudflare secrets, never sent to the browser | `worker.test.mjs` |
| Amounts checked on the server | Price up to 1000, tip up to 100, strict format, showtime between 1 minute and 30 days ahead | `worker.test.mjs`, `stellar.test.mjs` |
| Users see and sign only what they asked for | The simulated transaction may only authorize the user's wallet, the expected vault function and token transfers from that wallet | `stellar.test.mjs` |
| Prepared transactions cannot be altered | Sealed with HMAC, valid for 180 seconds, usable for one purpose only | `worker.test.mjs`, `oda.test.mjs` |
| Sponsor account protection | At most 10 XLM per transaction, no authority over the sponsor's own funds, at most 20 new wallets, 20 new rooms and 300 transactions per IP per day, 10 new rooms per wallet per day | `cuzdan.test.mjs`, `sayac.test.mjs` |
| Test USDC limits | Once per wallet, 10 times per IP per day | `cuzdan.test.mjs` |
| Only ticket holders enter a room | The passkey signature is verified and the ticket is read from the chain | `oda.test.mjs`, browser test |
| No watching after a refund | The video is withheld until showtime, tickets are read again at the start | browser test |
| Room permissions | Only the host can change the video, control playback or remove people. Chat is limited to 5 messages per 5 seconds | browser test |
| CSRF | POST and WebSocket requests must come from the same origin, bodies must be JSON and at most 16 KB, larger ones are cut off while reading | `worker.test.mjs`, `sayac.test.mjs` |
| Daily limits hold under parallel requests | Each limit is counted in one place, a Durable Object, before anything is sent | `cuzdan.test.mjs`, `sayac.test.mjs` |
| Rate limit | 40 requests per minute per IP and path. All watch rooms share one counter, IPv6 users are counted per /64 network | `worker.test.mjs`, `sayac.test.mjs` |
| Rooms cannot be blocked from outside | Connections that have not shown a ticket are counted separately and the oldest are closed first | `sayac.test.mjs` |
| XSS | User text is written with `textContent`, control characters are removed, strict CSP | `worker.test.mjs`, browser test |
| Third-party scripts | YouTube's player is allowed only on the watch room page, never on the page where payments are approved | browser test |
| Security headers | CSP, HSTS, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, COOP | `worker.test.mjs` |
| Logging | Rejected signatures, unknown origins, rate limits and entries without a ticket are logged | |

"Browser test" means an end-to-end run with three users, virtual passkeys and a mock Stellar RPC on 28 December 2026. That script is not part of this repository.

## Not applicable

There are no passwords, password reset links or SQL queries.

## Review on 28 December 2026

The author reviewed the server, contracts and front end before submission, with AI assistance. This is not an independent audit. These problems were found and fixed:

| Problem | Effect | Fix |
| --- | --- | --- |
| Test USDC limit was read and then written | 12 parallel requests got the test USDC 12 times | Atomic counter |
| No daily limit on creating rooms | One person could spend the sponsor's test XLM and fill the room list | Limits per wallet and per IP |
| Limits used the full IPv6 address, and the room number was part of the rate limit key | Limits could be avoided by changing addresses or room numbers | /64 networks, one shared key |
| Connections without a ticket used up room places | A room could be blocked for ticket holders | Separate count |

## Known limits

- Someone with many IP addresses can still create many rooms, and the site lists only the 60 newest ones.

- The contracts have not been audited independently.
- `npm audit` reports two advisories in `axios`, which the Stellar SDK depends on. They concern slash-only base URLs and prototype pollution during request cleanup. The server talks only to a fixed RPC address, so we do not consider them exploitable here.

## Reporting

Email smeagol@kinoagent.xyz.
