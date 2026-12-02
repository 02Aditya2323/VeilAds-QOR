# Design decisions and spike outcomes

The brief left stack, structure and many mechanics open. This file records what we chose and why, and what the day-1 spikes found. Raw spike output lives in [`docs/spikes/`](spikes/).

## Day-1 spikes

| # | Question | Outcome | Evidence |
|---|---|---|---|
| 1 | Does QoreSeal run in the browser? | **Yes, no polyfills.** `@qorechain/qoreseal` 0.1.0 and its dependencies (`@qorechain/qoresign`, `@qorechain/pqc`, noble, scure) are pure JS. The Vite production bundle (all crypto included) is 244 KB, 77 KB gzipped. In headless Chromium: all keys from a phrase ≈ 120 ms, seal 12 ms, open 8 ms, wrong-purpose envelope refused. | `docs/spikes/01-browser-crypto.json`, `scripts/dev/spike-browser.ts`, `apps/web/spike.html` |
| 2 | ML-DSA-87 signing in the browser, accepted by `pqcVerify`? | **Yes.** `@qorechain/pqc` (`mldsa.sign`: FIPS 204, deterministic, empty context) signs in ≈ 35 ms in Chromium. An `eth_call` to `0x…0a01` with a locally made key and signature returns `true`, and `false` for a one-character change to the message. `pqcKeyStatus` returns the 4-tuple `(registered, algorithmId, pubkey, possessionProven)`; the testnet faucet's own account is `registered: true, possessionProven: false`, so the proof gate matters. | `docs/spikes/01-browser-crypto.json`; precompile check in this file's history; `scripts/spike.ts` #5 |
| 3 | How does a relayer send EVM transactions? | Two lanes exist. (a) The **EVM window**: a hybrid-signed `MsgOpenEVMWindow`, at most 17,280 blocks / 1,000 txs / a value cap / 16 allowed targets, opening advances the nonce, rotating the PQ key closes it. (b) **`MsgCrossVMCall` with `target_vm = "evm"`**, signed hybrid by the account itself: the EVM Window Reference lists it under "what the window does not govern", it runs as the signer's own 0x address, and it carries an ML-DSA-87 signature. **We use (b) for every contract call that carries no value** (batches, claims, bid-root commits, `setAgent`, `setAnchor`): no window bookkeeping, and every VeilAds settlement transaction is post-quantum signed at the transaction level too. **Finding:** the SDK sends `source_vm: "evm"`, but the chain's `ValidateBasic` refuses `source_vm == target_vm` (`source and target VM must differ`); sending `source_vm: "cosmwasm"` works and the EVM sees the signer's own 0x address as `msg.sender` (tx `975384DD…70DD`, 339,586 gas ≈ 0.034 QOR, relayer had no window). Value-carrying calls (funding a campaign) use (a) with the tightest window: `allowed_targets = [VeilAdsMarket]`, `max_txs` = the calls needed, value cap = escrow + max fees. | `scripts/spike.ts` #3 → `docs/spikes/02-onchain.json`; `packages/core/src/chain.ts` (`msgEvmCall`), `packages/core/src/evmlane.ts` |
| 4 | Registration from a web app; first QOR for fees | Browser signing works with QoreSign `signHybrid` for eth-style (`eth_secp256k1`, coin type 60) accounts: pubkey type `/cosmos.evm.crypto.v1.ethsecp256k1.PubKey`, keccak-hashed SignDoc. REST and EVM JSON-RPC both send `access-control-allow-origin: *`, so the browser talks to the chain directly. For fees, the relayer issues a **fee grant** (`AllowedMsgAllowance` that only pays `MsgRegisterPQCKeyV2` and `MsgRegisterKEMKey`, capped at 0.4 QOR, expiring in 2 h). The grant also creates the account, so a viewer registers holding **0 QOR** (confirmed: grant `77FCD288…FC93`, registrations `B80C2EAD…5A75` and `7978EBF3…2D`, viewer balance 0 uqor afterwards). Fallback (`ONBOARD_MODE=send`): the relayer sends 0.4 QOR instead. | `scripts/spike.ts` #4; `services/relayer/src/service.ts` |
| 5 | Precompiles from a deployed contract | `settleBatch` simulated against the live contract with the Oracle's real signature passes `pqcKeyStatus` (proven) + `pqcVerify`; a forged signature reverts. Then for real: 12+ batches settled on chain (e.g. epoch 1 `700A7C9F…4A69`) and a claim paid on a viewer's ML-DSA-87 signature (`61D5FBD4…E6F0`). The contract's `batchMessage` and the TypeScript encoder agree byte for byte (also checked on anvil in CI-style tests). | `scripts/spike.ts` #5; `packages/core/test/encoding.test.ts` |

## Measured costs on diana (gas price 0.1 uqor/gas)

| Action | Gas | QOR |
|---|---|---|
| Register ML-DSA-87 key (classical-only) | ~300k | ~0.03 |
| Register ML-KEM-1024 key (hybrid) | ~400k | ~0.04 |
| `commitBidRoot` via `MsgCrossVMCall` | ~340k | ~0.034 |
| `settleBatch` (ML-DSA-87 sig, pqcVerify, a few credits) + cross-VM note | ~1.2M | ~0.12 |
| `settleBatch` without the cross-VM note (default) | ~0.9M | ~0.09 |
| Deploy `VeilAdsMarket` (EVM lane) | 4.21M | ~0.42 |

**Keeping transactions minimal.** Viewers send exactly two transactions in their life (key registrations, paid by a fee grant) and never touch the EVM. A batch is posted only when there are new verified views or slashes. A viewer cashes out all unlocked earnings in one claim. **Bidder agents:** with one agent identity per advertiser, every new viewer costs one root commitment per advertiser; the demo therefore runs a **shared managed agent** (one commitment per round for every advertiser, `BIDDER_SHARED_AGENT=1`, default). Per-advertiser agents remain supported (`BIDDER_SHARED_AGENT=0`): they keep each advertiser's targeting away from the operator of other advertisers' agents, at N× the commit cost. Either way no advertiser ever sees another's bids, and the bids themselves are sealed per viewer. The bidder also skips accounts already flagged on chain. The cross-VM note per batch is proven (epoch 12) and switched off by default (≈0.3M extra gas per batch). The Oracle batches every 25 s, so one batch carries several views and the batch fee is shared instead of paid per view. The seed script sends all of an advertiser's new campaigns through one EVM window.

## Architecture choices

**One contract.** `VeilAdsMarket` (17.8 KB runtime) holds campaigns, bid-root commitments, settlement, the viewer ledger, bonds, claims and challenges. A single contract keeps every money movement atomic and the solvency invariant checkable in one place. `QorePrecompiles` is a library with length-checked low-level calls.

**Every account is eth-style (coin type 60).** The same 20 bytes are the `qor1…` and `0x…` forms, so the contract keys viewers by the address whose ML-DSA key `pqcKeyStatus` reads, and any account can use the EVM lane if it must. QoreSign and the QoreChain SDK derive identical addresses and canonical ML-DSA keys for this path (checked).

**Bids are committed as Merkle roots.** A bidder agent seals one standing bid per (campaign, viewer) per round, builds a Merkle tree over `keccak256(abi.encode(campaignId, viewer, keccak256(bidJson)))`, and commits the root with `commitBidRoot`. Roots are keyed by committer, so nobody can front-run an agent's root. The viewer's receipt carries the openings (bid JSON + proof) of the winner and runner-up; the Oracle checks them against roots committed by the campaign's agent.

**Price is re-derived, not trusted.** The device claims a clearing price and relevances. The Oracle recomputes the GSP price from the committed bids and the claimed relevances, and refuses a winner that didn't outscore the runner-up. Relevance itself is a claim (the profile never leaves the device); the bound that matters holds regardless: a viewer is never paid more than the winning advertiser's own committed `maxPrice`, and never above the caps. The salted profile commitment in each receipt is the dispute hook.

**Economics.** Advertiser pays `clearing × min(1, m)`; viewer earns `clearing × 70% × m`; the protocol keeps the rest. With `m` in [0.5, 1.4] the viewer never gets more than the advertiser paid and the protocol share stays at most 30% (the contract caps it at 35% per batch to absorb rounding). Weak attention therefore costs the advertiser less instead of enriching the protocol.

**Bond from first earnings.** Half of each early credit fills a bond (demo target 2 mQOR). It is released after `bondReleaseDelay` of good standing (demo 15 min). Slashing takes the bond plus everything still pending; credits that already cleared the holding period stay with the viewer (the watchdog acts during the holding period).

**Challenges reverse a whole batch.** In an unlinked netting batch you can't reverse one campaign's views without the others. An upheld challenge refunds every debit of the batch pro rata out of what is still recoverable (the batch's voided credits + its unreleased fee), so a bot slashed earlier never gets refunded twice. A Foundry invariant checks that the contract balance equals its liabilities exactly through random batches, claims, slashes and challenges.

**Fee release.** A batch's protocol fee is claimable only after its challenge window closes, so a reversal can always cancel it.

**Demo timings.** Holding period 45 s, Oracle batch every ~25 s, bond release 15 min, daily cap 300 mQOR, max price per view 20 mQOR. Production would use days, not seconds; all are owner-set parameters within hard bounds coded in the contract.

**Receipts use QoreSign message signing**, not raw ML-DSA: `signMessage` is domain-separated (it can never be replayed as a transaction signature) and the QoreSeal docs recommend it for authenticating a sender. Claims and Oracle batches use raw ML-DSA-87 over the exact tagged message the contract builds, because `pqcVerify` checks raw signatures (the Workshop 2 `QDayVault` pattern: tag, chain id, contract, recipient, amount, nonce).

**Recall cards** are generated on the device (it knows what it showed) and scored by the Oracle against the viewer's own receipt sequence. Instant feedback in the UI is local; the multiplier comes from the Oracle.

**Answer correctness is returned to the viewer after they answer.** That's a UX choice: it leaks an answer only to someone who already answered, and a key leaking across accounts shows up in the watchdog as identical, too-perfect answers.

**Feed variety.** The device skips campaigns from its last three reels when another eligible bid exists, and counts queued-but-unwatched reels against each campaign's frequency cap. The auction still decides among what remains.

**Creative prefetch.** Bids carry the creative reference; creatives are public files. The app prefetches videos for all its bids, so the file server can't tell which ad won.

**Services in plain Node.** Four small services (relay, Oracle + watchdog, relayer, bidder agents) on `node:http` and `node:sqlite`, no framework, no native modules. They run as separate processes with separate keys; a gateway serves the built app and proxies `/api/*` for a single-port deployment.

**No LLM in the product.** An early Studio assistant (audience suggestions, drafted questions) was removed: advertisers pick topics and write questions themselves, and no model ever touches campaign or viewer data.

## Scale path (not built)

Standing bids are O(advertisers × viewers): fine for the hackathon, not for millions of viewers. Production options:

- **Epoch re-sealing**: bids valid for an epoch (e.g. a day), sealed in batches with one commitment per agent per epoch.
- **Cohort keys**: QoreSeal `EpochKeyManager` seals an epoch key to a cohort of viewers; one bid per campaign per cohort, encrypted once. The device still runs the auction locally.
- **Sharded relay** keyed by address prefix; the relay is stateless apart from ciphertext.
- **Agent spending rules** (QoreChain authenticators) to bound each agent's gas wallet.

## Out of scope (by design)

Real fiat payouts, KYC or real-world identity; full production scaling of standing bids (path above); a trustless replacement for the Oracle (roadmap: a 2-of-3 committee, natural with multi-recipient QoreSeal envelopes; see `AUDIT.md`).
