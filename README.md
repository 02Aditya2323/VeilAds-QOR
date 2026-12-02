<p align="center">
  <img src="docs/img/banner.png" alt="VeilAds: ads that pay you, interests that stay on your phone" width="100%" />
</p>

<h3 align="center">
  <a href="https://veilads-qor.onrender.com">Live app</a> &nbsp;·&nbsp;
  <a href="https://youtu.be/ZFZqwsxOOQQ">Demo video</a> &nbsp;·&nbsp;
  <a href="https://explore.qore.network/address/0x8b5a2cd38d17b9aeba284ae2b0c704ebfab37986?network=testnet">Deployed contract</a> &nbsp;·&nbsp;
  <a href="#deployed-contracts-and-testnet-addresses">Testnet addresses</a> &nbsp;·&nbsp;
  <a href="AI_USAGE.md">How AI built it</a>
</h3>

<p align="center">
  <a href="https://github.com/02Aditya2323/VeilAds-QOR/actions/workflows/ci.yml"><img src="https://github.com/02Aditya2323/VeilAds-QOR/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/QoreChain-qorechain--diana-14b8a6" alt="QoreChain testnet" />
  <img src="https://img.shields.io/badge/track-Encrypted%20Apps-0ea5e9" alt="Track: Encrypted Apps" />
  <img src="https://img.shields.io/badge/PQC-ML--KEM--1024%20%C2%B7%20ML--DSA--87-8b5cf6" alt="ML-KEM-1024 and ML-DSA-87" />
  <img src="https://img.shields.io/badge/license-MIT-22c55e" alt="MIT licence" />
</p>

# VeilAds

**An ad network that pays you for your attention and never learns who you are.**

You scroll a short video feed. Every ad you really watch earns you QOR. Your interests are kept **only on your phone**. Advertisers never see who you are, the network never sees your profile, and everything that crosses the wire is protected with **post-quantum cryptography on QoreChain**.

> Ad companies harvest your profile today. On any other chain it can be decrypted after Q-Day. VeilAds never puts it on the network at all, and pays you instead.

Built for QoreChain **Build Before Q-Day** · track **Encrypted Apps** · live on testnet **`qorechain-diana`** · MIT licence.

![Watch, answer, stay private, cash out](docs/img/showcase.png)

---

## Why this needs to exist

**1. Your attention is the product, and you aren't paid for it.** Social apps and ad networks record what you watch, like and skip, build a profile, and sell access to you in real-time auctions, billions of times a day. You get nothing back, and the profile leaks, gets sold on, or is breached.

**2. "Encrypted" isn't enough anymore.** Today's encryption (RSA, elliptic curves) will be broken by large quantum computers. Attackers don't need to wait: they can **copy encrypted data now and decrypt it later** ("harvest now, decrypt later"). A profile of your habits, health worries and money problems is still valuable in ten years. Data that must stay private for years has to be protected with post-quantum cryptography **today**.

**3. So we flipped the deal.** In VeilAds:

- **the viewer is paid** for every verified view (70% of what the advertiser pays);
- the **interest profile never leaves the device**, so the auction runs *on the phone*;
- bids, receipts and answers are sealed with **ML-KEM-1024** (QoreSeal), and payouts are signed with **ML-DSA-87** and checked on chain;
- advertisers pay only for **real attention**, and bot farms lose money instead of making it.

## Why QoreChain

VeilAds needs post-quantum security in the **base layer**, not bolted on. QoreChain has all of them built in:

| VeilAds needs… | QoreChain gives us… |
|---|---|
| Users who hold post-quantum keys the chain itself trusts | **On-chain PQC key registry**: ML-DSA-87 keys with proof of possession, ML-KEM-1024 keys via `MsgRegisterKEMKey` |
| Bids sealed to one specific viewer that only their phone can open | **QoreSeal** (ML-KEM-1024 + X25519 hybrid) + **recipient cards** bound to the registered keys |
| A contract that can check a post-quantum signature | **`pqcVerify` precompile** (`0x…0a01`) and **`pqcKeyStatus`** (`0x…0a02`) |
| Transactions that stay safe after Q-Day | **Hybrid-signed** native transactions (secp256k1 + ML-DSA-87) |
| Servers that call the contract without exposing an EVM key | **`MsgCrossVMCall`** (native → EVM) and the **CrossVM bridge** (`0x…0901`) |
| Advertisers funding escrow safely from the browser | **Scoped EVM windows**: one allowed target, exact value cap, closed after use |
| New users with 0 QOR | **Fee grants** that can pay *only* for key registration |

## Try it

### Live

**[veilads-qor.onrender.com](https://veilads-qor.onrender.com)**: open **`/judge`** for the guided path. (Free hosting can take ~30 s to wake up on the first visit.)

**[Watch the demo video](https://youtu.be/u6p8SWO_3SI)** for the full flow: viewer, advertiser, bot farm and settlement.

### Locally

```bash
npm install                 # Node 22+
npm run forge-std           # once, for the Foundry tests
npm run dev                 # 4 services + the web app → http://localhost:5173
```

The services use the deployed contract and the keys in `.env` (see [Run your own](#run-your-own)). Then:

- **Judge mode, `/judge`:** (1) create a viewer vault in one tap, swipe topics, watch, answer and cash out in under two minutes with no wallet setup; (2) launch a campaign as a pre-funded sample advertiser; (3) start the bot farm and watch it get flagged and slashed.
- Viewer app `/app` · Campaign Studio `/studio` · landing page `/`.
- One port, production style: `npm start` builds the app and serves everything on `:8080` (or use the `Dockerfile`).

Measured in a real (headless) Chrome run of the judge path (`scripts/dev/ui-flow.ts`): keys registered on chain **12 s**, first ad **17 s**, answer scored **29 s**, earnings unlocked **90 s**, cashed out with an ML-DSA-87 signature **94 s**.

## How it works

![VeilAds architecture](docs/img/architecture.png)

1. **One-tap onboarding.** The browser makes a 24-word phrase and derives three keys from it: secp256k1, ML-DSA-87 and ML-KEM-1024. The relayer grants a fee allowance that can **only** pay for key registration, so a brand-new account registers its **ML-DSA-87 key (with proof of possession)** and its **ML-KEM-1024 key** while holding 0 QOR, then publishes its **recipient card**.
2. **Sealed bids.** Each advertiser's bidder agent **checks the viewer's card against the chain** (`verifyRecipientCard`: KEM registry + proven ML-DSA key). It seals one bid per campaign for that viewer (`veilads-bid-v1`, bound to the viewer's address), drops it at the relay (which only ever sees ciphertext), and commits the round's Merkle root on chain (`commitBidRoot`).
3. **The auction runs on the phone.** `score = maxPrice × relevance(profile, targeting)`. The winner pays the generalised second price, capped at its own committed max. The profile never leaves the device.
4. **Attention moments.** An advertiser question at the end of an ad, and recall cards ("Which of these did you see two reels ago?") every few reels. Correct answers grow a **0.5×–1.4× multiplier**. Answers are scored off-device, so correct answers never reach viewers.
5. **Receipts.** Signed with QoreSign (secp256k1 + ML-DSA-87) and sealed to the Attention Oracle (`veilads-receipt-v1`). They carry the bid openings, quality signals, answers and a **salted profile commitment**, never the profile itself.
6. **Settlement.** Every ~25 s, if there is anything new, the Oracle posts one netting batch: per-campaign **debits** and per-viewer **credits** in two unlinked lists, plus a Merkle root of the accepted receipts, **signed with ML-DSA-87**. The contract checks the Oracle's registered, proven key and the signature with **`pqcVerify`**, then enforces conservation, escrow, daily budgets, a per-view price cap, viewer daily caps and a holding period. Advertisers can challenge a batch while it is held.
7. **Cash out.** The viewer signs the exact payout with **ML-DSA-87** in the browser. The relayer submits it and pays the gas, and `pqcVerify` authorises it. **A stolen classical key cannot claim.**

### Bot protection, honestly

No app can *prove* a human watched: the device belongs to the user, and a bot with a vision model can pass any quiz. So VeilAds makes bot farms **unprofitable and visible**:

- view-quality signals and attention moments make automation harder and produce a signal;
- an **earnings bond** is filled from the first earnings (no deposit for real users) and slashed if flagged;
- daily caps, per-ad frequency caps, a max price per view, and a **holding period**;
- a **watchdog** spots same-funder clusters, registration bursts, lockstep timing, and superhuman or too-perfect answers. Flagged accounts lose their pending earnings and bond, advertisers are refunded **on chain**, and the reasons show up in the dashboard;
- only accounts with a **proven ML-DSA-87 key** can earn.

### Who learns what

| Party | Learns | Never learns |
|---|---|---|
| Public chain | Campaign escrow and total spend; viewer earnings totals; commitments | Profiles, bids, targeting, which viewer saw which ad |
| Advertiser | Aggregate views, spend, recall % | Any viewer's identity or profile; competitors' bids |
| Envelope relay | Ciphertext sizes and recipients | Any plaintext |
| Attention Oracle | Which viewer verified which views; answer correctness | Profiles (never sent) |
| Viewer's device | Everything about itself; bids sealed to it | Anything about other viewers |

Viewers can check this themselves: **What Veil knows → Prove it** shows what the relay holds (ciphertext sizes), what the chain knows, the profile's only trace (a salted hash kept on the device), and a live log of every request the device made.

## Try it live

**[veilads-qor.onrender.com](https://veilads-qor.onrender.com)**: open **`/judge`** for the guided path. (Free hosting can take ~30 s to wake up on the first visit.)

**[Watch the demo video](https://youtu.be/ZFZqwsxOOQQ)** for the full flow: viewer, advertiser, bot farm and settlement.

## QoreChain features used

| Requirement / feature | Where it lives |
|---|---|
| **ML-KEM-1024** (QoreSeal hybrid) | bids, receipts, answer keys, campaign configs: [`packages/core/src/seal.ts`](packages/core/src/seal.ts) |
| **Registered recipient keys** (`MsgRegisterKEMKey`) | every viewer, the Oracle, the agents: [`packages/core/src/registration.ts`](packages/core/src/registration.ts) |
| **ML-DSA key binding** (recipient cards) | `verifyRecipientCard` before every seal: `resolveRecipient` in `seal.ts` |
| **Client-side encryption and decryption** | agents seal; the viewer's browser opens: [`apps/web/src/lib/viewer.ts`](apps/web/src/lib/viewer.ts) |
| **ML-DSA-87 + `pqcVerify`** | Oracle batches and viewer claims: [`contracts/src/VeilAdsMarket.sol`](contracts/src/VeilAdsMarket.sol) |
| **`pqcKeyStatus`** (`possessionProven`) | Oracle key, claimants, the earning gate: [`contracts/src/QorePrecompiles.sol`](contracts/src/QorePrecompiles.sol) |
| **Hybrid-signed native transactions** | every transaction, including contract calls via `MsgCrossVMCall` (no EVM window) |
| **Scoped EVM window** | only to fund escrow: `allowed_targets=[VeilAdsMarket]`, exact value cap |
| **Fee grants** | 0-QOR onboarding, restricted to key-registration messages |
| **CrossVM bridge + `qday-receipts`** (optional) | `npm run anchor -- on` writes `veilads epoch N root 0x…` to the native receipt book on each batch (proven in epoch 12; off by default to save ≈0.03 QOR per batch) |

## Deployed contracts and testnet addresses

Network **`qorechain-diana`** · EVM chain id **9800** · explorer `https://explore.qore.network/tx/<hash>?network=testnet`

| Contract / account | Address |
|---|---|
| **VeilAdsMarket** | [`0x8b5a2cd38d17b9aeba284ae2b0c704ebfab37986`](https://explore.qore.network/address/0x8b5a2cd38d17b9aeba284ae2b0c704ebfab37986?network=testnet) (deploy block 11,092,799) |
| Attention Oracle (ML-DSA-87 batch signer) | `0x9EB3B2A16c63B4df50ea7D5cF9B42DD8E5cD8CC6` |
| Relayer | `0x8Fe5866D537C52231E78f1cbbeA04a91a25A4211` |
| Treasury / owner | `0x3C03375E185150Bb5C86daea0bCFd4DB4F0B1689` |
| Shared bidder agent | `0x0d3799ae3326A6352fFb467270e22f512Ca3e6E1` |
| `pqcVerify` / `pqcKeyStatus` precompiles | `0x0000000000000000000000000000000000000a01` / `…0a02` |
| CrossVM bridge | `0x0000000000000000000000000000000000000901` |
| `qday-receipts` (native, governance-approved) | `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` |

**On chain so far:** 12 campaigns (#1 Stride, #2 PixelForge, #3 BrewLab, #4 Nomad, #5 Pulse Audio, #6 Greenloop, #7 Kestrel Bikes and #12 Stack'd from the Studio UI, #8–11 live-action ads), **41 ML-DSA-87 settlement batches**, and every hash in [`deployments/diana.json`](deployments/diana.json).

<details>
<summary><b>Transaction hashes</b> (deploy, end-to-end runs, bot farm, campaigns)</summary>

**Deploy**

| Step | Tx |
|---|---|
| Open EVM window (deploy needs an unscoped one) | `CB124597CEBCE5D0B3BCC352A736387305B0B7C74D9129CB65259F00D65B6AEB` |
| Deploy `VeilAdsMarket` | `0x886dbd5b6fa9f29cc9bf9cbee7e4b368e9998e3f852b3cd9189a086b61bb4dfa` |
| Close the window again | `F5839E80F7262ED477986E50C0B51F0531519BF19216B27169D1C0356FED5002` |

**Final release check** (`npm run e2e`, a brand-new viewer, epoch 41)

| Step | Tx |
|---|---|
| Relayer fee grant (creates the account) | `8421DDC36ABDD2EC8DE476A19CD3E7FB1CFF4719FE439A99F202E65CC895CE0E` |
| Viewer registers ML-DSA-87 key (proof of possession) | `FE4D072645BE3BC2017281297C56FDEB6E3E5A8164C8FCD6027BAF3959677ED4` |
| Viewer registers ML-KEM-1024 key (hybrid-signed) | `4A6A47F4521A3F48C62EBDBEBDAB747E889C8625725D2F8E879D68F48318A03D` |
| `settleBatch` epoch 41 (Oracle ML-DSA-87 sig, `pqcVerify`) | `8743021F528AD7AAE9909E7A44EAF2F389BF6DC43E6952C14CC28D09D60FCE5E` |
| Claim 6.08 mQOR on the viewer's ML-DSA-87 signature | `CE8F2848B2D5B25D0B28C5073F7831347CC87C9400C3A6F3F3613DCD9B64C4E8` |

**First end-to-end run**

| Step | Tx |
|---|---|
| Relayer fee grant (creates the account) | `A54DD806443BBB27C934367F6AA93DE32747A9B7FCE4F3515C7C8AF640ACAA81` |
| Viewer registers ML-DSA-87 key (proof of possession) | `A4021E37AAB63326C06DC419ADDB363E139E16BACEDF5E0383C3187DBFC77618` |
| Viewer registers ML-KEM-1024 key (hybrid-signed) | `88A65F0775F4F8CC97CC78E92C23EB8E8325FE969141281322288A4C6B62AC5F` |
| Agent commits the bid round's Merkle root | `91CCC1A94799ADB569DF47C1BEE1CBF53B36D0A4654352D36B3236D8A7368363` |
| `settleBatch` epoch 2 (Oracle ML-DSA-87 sig, `pqcVerify`) | `A7DDD9E8409FB01AACD667E28A06E24C656D3EC9F372F83C376CFB8D4E42CB7D` |
| `settleBatch` epoch 3 | `A07062C7DD2D35A242475CE40D744EA5658C5D388CE275E61840C0FF85D8B1D7` |
| Claim paid on the viewer's ML-DSA-87 signature | `61D5FBD40975ABD526B769B509C3A1EE8E8F0AE3D2721E18E1BBDD13D14DE6F0` |

**Bot farm** (`npm run botfarm`)

| Step | Tx |
|---|---|
| One wallet funds 3 accounts in one `MsgMultiSend` | `5BE02839223D3761E39B81CE945C25E1591421292EF3494C6BDA0FDFDE018EE5` |
| Epoch 7 credits the bots' first views (pending) | `3E34A3E337ECF4A23FDFAAF654E407F3E29867A21EAF8107886C4E9E8436A2BE` |
| Epoch 8 slashes their pending earnings + bonds, refunds advertisers 10.1 mQOR | `7DB4115F69B9FCF654E1DB6C92A141FCE2B0212A39FCA36A720891E75C4CA5C3` |

**Campaigns and spikes**

| Step | Tx |
|---|---|
| Stride: scoped EVM window (allowed target = market) | `2871D910600DFA428A9A8F690BB43C74A3E4E502D87396881E87E7F1E29EC6BE` |
| Stride: `createCampaign` #1 (0.5 QOR escrow) | `0xd16a969eaffcf49f8b94f8206cc52f7e34d62898dbf00a0d71c5f109d83866c8` |
| Relayer → contract via `MsgCrossVMCall`, no EVM window (spike #3) | `975384DD838AA66E0C00658B553FE74233CE07280FBB9DF2BBFCCA70FF3A70DD` |
| Fee-granted registration of a 0-QOR account (spike #4) | `B80C2EAD41AFC3CD861F72D7FC67F5EC5A1537AC2006E3A003DE16FBA2B65A75` |
| Batch epoch 12 + cross-VM note in `qday-receipts` | `707B0D3238760610D7A4AEC241B2264E86AF1612F2EA61A2DDB4344EE4A62BF1` |
| Live-action campaigns #8–11: one EVM window for all four | e.g. Courtside #11 `0x112dda879fd15c57919504a3dfbe525fde2dd12b3b3ac5c9484d3fdac76c0092` |

</details>

## Cost and scale

Viewers send exactly **two transactions in their whole life** (key registrations, paid by a fee grant) and never touch the EVM. Thousands of views are netted into **one** settlement batch.

| Action (measured on diana, 0.1 uqor/gas) | Gas | QOR |
|---|---|---|
| Register ML-DSA-87 key | ~300k | ~0.03 |
| Register ML-KEM-1024 key (hybrid) | ~400k | ~0.04 |
| `commitBidRoot` via `MsgCrossVMCall` | ~340k | ~0.034 |
| `settleBatch`: ML-DSA-87 sig + `pqcVerify`, any number of views | ~0.9M | ~0.09 |
| Deploy `VeilAdsMarket` | 4.21M | ~0.42 |

Scaling path (designed, not built): standing bids grow with advertisers × viewers, so production would use **cohort keys** (QoreSeal `EpochKeyManager`: one bid sealed once per cohort, auction still on the device), **epoch re-sealing**, a **sharded relay**, and a **2-of-3 Oracle committee**. Details in [`docs/DECISIONS.md`](docs/DECISIONS.md).

## Tests and CI

```bash
npm run typecheck        # services, scripts, shared library and web app
npm run test:contracts   # 38 Foundry tests: unit, fuzz, exact-solvency invariant (vm.etch precompile stand-ins)
npm run test:core        # 13 tests: auction, Merkle, tampered/wrong-purpose envelopes, stale cards, receipts, TS ≡ Solidity encoding
npm run e2e              # full lifecycle on qorechain-diana, prints tx hashes
npm run botfarm          # a bot farm flagged and slashed on chain
```

[GitHub Actions](.github/workflows/ci.yml) runs the typecheck, the library tests, the web build, the Foundry suite and a Docker build on every push and pull request.

## Deploy

The whole stack (four services plus a gateway that serves the app and proxies `/api/*`) is **one Docker container**.

**Render (recommended):** *New → Blueprint →* pick this repo. [`render.yaml`](render.yaml) sets everything up. Render then asks for the testnet mnemonics from your `.env` (`ORACLE_`, `RELAYER_`, `AGENTS_`, `ADVERTISERS_`, `BOTFARM_`, `TREASURY_MNEMONIC`); they are stored in Render, never in the repo. The health check is `/api/relay/v1/health`. On first start, the relay loads [`deployments/bootstrap/`](deployments/bootstrap/) (public campaign metadata and sealed envelopes, no keys), so a fresh server shows the same campaigns as the chain. Run only **one** live copy per set of keys, because two Oracles would race to settle the same batches.

**Anywhere else:**

```bash
docker build -t veilads .
docker run -p 8080:8080 --env-file .env -v veilads-data:/data veilads
```

The gateway listens on `$PORT` (Render, Railway, Fly…), then `GATEWAY_PORT`, then 8080.

## Run your own

```bash
npm run init-env        # one key per role in .env (gitignored); prints the treasury address
# fund the treasury from the faucet (https://dashboard.qorechain.io/faucet); ~20 QOR is enough
npm run setup:chain     # register keys, fund service accounts in one MsgMultiSend
npm run deploy          # VeilAdsMarket via a short EVM window, closed afterwards
npm run spike           # on-chain spikes → docs/spikes/02-onchain.json
npm run services &      # then: npm run seed
npm run anchor -- on    # optional: cross-VM receipt per batch (+≈0.3M gas each)
```

## Try it locally

```bash
npm install                 # Node 22+
npm run forge-std           # once, for the Foundry tests
npm run dev                 # 4 services + the web app → http://localhost:5173
```

The services use the deployed contract and the keys in `.env` (see [Run your own](#run-your-own)). Then:

- **Judge mode, `/judge`:** (1) create a viewer vault in one tap, swipe topics, watch, answer and cash out in under two minutes with no wallet setup; (2) launch a campaign as a pre-funded sample advertiser; (3) start the bot farm and watch it get flagged and slashed.
- Viewer app `/app` · Campaign Studio `/studio` · landing page `/`.
- One port, production style: `npm start` builds the app and serves everything on `:8080` (or use the `Dockerfile`).

Measured in a real (headless) Chrome run of the judge path (`scripts/dev/ui-flow.ts`): keys registered on chain **12 s**, first ad **17 s**, answer scored **29 s**, earnings unlocked **90 s**, cashed out with an ML-DSA-87 signature **94 s**.

## Repository

```
contracts/          VeilAdsMarket.sol, QorePrecompiles.sol, Foundry tests (+ solvency invariant)
packages/core       isomorphic TypeScript: accounts, taxonomy, auction, bids/Merkle, receipts, QoreSeal, hybrid txs
packages/server     tiny HTTP + SQLite kit for the services (node:http, node:sqlite)
services/relay      envelope relay (ciphertext, cards, public campaign metadata, creative store)
services/oracle     Attention Oracle + watchdog + batcher
services/relayer    fee grants, claims, batches, judge-mode helpers, bot-farm launcher
services/bidder     bidder agents
apps/web            viewer PWA, Campaign Studio, judge mode (Vite + React)
creatives/          generator for the demo ads: 6 animated + 4 live-action (stock footage + on-screen text)
scripts/            init-env, setup-chain, deploy, spike, seed, e2e, botfarm, anchor, gateway; dev/ browser tests
deployments/        diana.json (addresses + every tx hash), bootstrap/ (fresh-deploy snapshot)
docs/               BRIEF.md, DECISIONS.md, AUDIT.md, spikes/, screens/, img/
```

## Docs

- [`docs/BRIEF.md`](docs/BRIEF.md): the original build brief: the problem, the rules and the open questions.
- [`docs/DECISIONS.md`](docs/DECISIONS.md): design choices, spike outcomes, measured costs, the scale path.
- [`docs/AUDIT.md`](docs/AUDIT.md): the post-quantum design and threat model (lying client, vision-model bot farms, Oracle trust, relay, key rotation, front-running) and known limits.
- [`AI_USAGE.md`](AI_USAGE.md): how this was built with an AI coding agent, step by step.

## Credits

- **QoreChain:** [`@qorechain/qoreseal`](https://www.npmjs.com/package/@qorechain/qoreseal), [`@qorechain/qoresign`](https://www.npmjs.com/package/@qorechain/qoresign) and [`@qorechain/pqc`](https://www.npmjs.com/package/@qorechain/pqc) (Apache-2.0), plus the patterns from the [build-before-qday](https://github.com/qorechain/build-before-qday) Workshops 2 and 3 (`QDayVault` signed-message pattern, `vm.etch` precompile tests, recipient cards, the cross-VM note format). The examples were read, not copied: no starter-kit code is vendored, and `create-qorechain-dapp` was not used.
- **Libraries:** [noble / scure](https://paulmillr.com/noble/) (cryptography), [viem](https://viem.sh), [cosmjs-types](https://github.com/confio/cosmjs-types), [Foundry](https://getfoundry.sh) + forge-std, React, Vite, Tailwind CSS, Motion, Lucide icons, `@napi-rs/canvas` + ffmpeg (ad rendering).
- **Media:** live-action footage from [Mixkit](https://mixkit.co/license/) (free licence, commercial use). All brands in the ads are fictional. Demo video made with [Remotion](https://www.remotion.dev) and [Kokoro](https://github.com/hexgrad/kokoro) TTS.

## Out of scope

Real fiat payouts, KYC or real-world identity; production scaling of standing bids (path above); a trustless Oracle (roadmap: a 2-of-3 committee). The demo parameters (45 s holding period, 15 min bond release) favour judging speed.

## Licence

[MIT](LICENSE)
