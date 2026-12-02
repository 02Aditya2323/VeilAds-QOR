# Security design and threat model

VeilAds v2 is a hackathon build on a testnet. This document says what is protected, by what, and where the limits are. It has not had an external audit.

## 1. Post-quantum design

| Primitive | Standard | Where it is used |
|---|---|---|
| **ML-KEM-1024 + X25519** (QoreSeal hybrid) | FIPS 203 | Standing bids, agent → viewer (`veilads-bid-v1`); view receipts and recall answers, viewer → Oracle (`veilads-receipt-v1`); answer keys, advertiser → Oracle (`veilads-answerkey-v1`); private campaign configs, advertiser → its bidder agent (`veilads-campaign-v1`). Each envelope binds the chain id and its purpose; bids and receipts also bind associated data (viewer address / Oracle address). |
| **Registered recipient keys** (`MsgRegisterKEMKey`) | — | Every viewer at onboarding (paid by a fee grant), the Oracle, every bidder agent. Rotation is supported (`Settings → Rotate encryption key`). |
| **Recipient cards** (`signRecipientCard` / `verifyRecipientCard`) | QoreSign message signing | Every sender verifies the card against both keys on chain (KEM registry + PQC registry, `possession_proven` required) **before every seal**: bidder agents, the viewer's device (sealing to the Oracle), Campaign Studio (sealing to the Oracle and the agent), the seed script. |
| **ML-DSA-87** | FIPS 204 | (a) Every native transaction is hybrid-signed (secp256k1 + ML-DSA-87) by QoreSign, including every contract call, sent as `MsgCrossVMCall`. (b) Oracle netting batches: raw ML-DSA-87 over `"VeilAds:batch:v1" ‖ chainid ‖ contract ‖ epoch ‖ keccak(batch)`. (c) Viewer cash-out: raw ML-DSA-87 over `"VeilAds:claim:v1" ‖ chainid ‖ contract ‖ viewer ‖ recipient(=viewer) ‖ amount ‖ nonce`. (d) Receipts: QoreSign `signMessage` (domain-separated ADR-36 + ML-DSA-87). |
| **`pqcVerify`** (`0x…0a01`) | on chain | `settleBatch` (Oracle signature) and `claim` (viewer signature) in `VeilAdsMarket`. |
| **`pqcKeyStatus`** (`0x…0a02`) | on chain | The Oracle's and the viewer's key are read from the chain's registry on every use (never stored), with `possessionProven == true` and algorithm id 1 required. Every credited viewer must hold a proven key (earning gate). |

Precompile hygiene: low-level `staticcall`, return length checked before decoding (an inactive precompile answers success + `0x`, which is treated as an error, `PrecompileInactive`); no value is ever sent to a precompile. Both behaviours have Foundry tests.

## 2. What each party learns

| Party | Learns | Never learns |
|---|---|---|
| Public chain | Campaign escrow and total spend; viewer earnings totals; commitments | Profiles, bids, targeting, which viewer saw which ad |
| Advertiser | Aggregate views, spend, recall % | Any viewer's identity or profile; competitors' bids |
| Envelope relay | Ciphertext sizes and recipients | Any plaintext |
| Attention Oracle | Which viewer verified which views; answer correctness | Profiles (never sent) |
| Viewer's device | Everything about itself; bids sealed to it | Other viewers' anything |

## 3. Threats and mitigations

### Lying client
The device is the user's: it can fabricate quality signals, relevances and answers.
- **Bounded damage.** A viewer is never paid more than the winning advertiser's own committed `maxPrice` for a view: the Oracle checks the winner's and runner-up's bid openings against Merkle roots the campaign's agent committed on chain, re-derives the GSP price from those bids, and refuses any price above the committed max. On chain, every debit is ≤ views × `maxPricePerView`, ≤ escrow, ≤ the daily budget; every credit is ≤ the viewer's daily cap; credits + fee ≤ debits.
- **Relevance is a claim.** The profile never leaves the device, so a client can claim a different relevance and shift *which* advertiser wins or the price within the bound above. The salted profile commitment in each receipt allows a dispute: the viewer can open it to an arbiter. Opening is documented, not automated.
- **Fabricated quality signals pass.** Honestly stated: client-side checks cannot prove a human watched. They raise the cost of naive automation and feed the attention signal.

### Bot farms (including ones with vision models)
A bot with a vision model can watch, read and answer. Layers that make farms unprofitable and detectable:
1. **Earn-your-way-in bond**: half of the first earnings are locked; slashed if flagged. No deposit is asked of real users.
2. **Holding period**: every credit is pending (demo 45 s, production days) and slashable while the watchdog looks.
3. **Caps**: daily cap per account, frequency cap per ad, max price per view.
4. **Gate**: only accounts with a proven ML-DSA-87 key earn. Every account costs registration fees, or a rate-limited sponsored grant from the relayer.
5. **Watchdog**: same-funder clusters (on-chain funding history), registration bursts, lockstep receipts, superhuman or too-perfect answers, identical watch times. Decisions are explained to advertisers in aggregate (“5 accounts funded by one wallet in a single transaction; answers in 156 ms on median”).
6. **Refunds**: slashed amounts are returned to the campaigns that paid for the flagged accounts' views.

Limits: a patient farm that funds accounts independently, behaves with human timing and earns slowly is hard to separate from people; the defence then is economic (the bond, the caps and the holding period limit earnings per account, while each account costs fees). The judge-mode sponsor is a whitelisted funder; in production that grant should sit behind proof of personhood or app attestation.

### Oracle trust
- **Trusted for**: privacy of view-to-viewer links (it sees which viewer verified which view) and fair scoring.
- **Not trusted with custody**: the contract enforces escrow, budgets, caps, conservation, the per-view price cap, and the holding period, and checks the Oracle's ML-DSA-87 signature with `pqcVerify` against its registered, proven key.
- **Challenges**: an advertiser whose campaign was debited can challenge a batch during the holding period (staking a bond). The arbiter (contract owner today) resolves: upheld reverses the batch (debits refunded pro rata from what is recoverable, credits voided, fee cancelled), rejected unfreezes it.
- **Never sees profiles**: receipts carry a salted hash only.
- **Roadmap**: a 2-of-3 committee. Multi-recipient QoreSeal makes it natural: one receipt envelope sealed to all members; the contract checks two ML-DSA-87 signatures.

### Envelope relay
Dumb, content-addressed storage. It learns sizes and recipients. It cannot read or forge content (QoreSeal is authenticated; bids are also bound to on-chain roots; receipts are signed). Abuse controls: rate limits, a per-recipient cap, structure validation. A malicious relay can withhold or drop envelopes (availability, not confidentiality); a viewer could cross-check the agents' committed counts. Slot ids are HMACs, so the relay cannot even group envelopes by campaign.

### Key rotation
Rotating the ML-KEM key retires the old card: `verifyRecipientCard` refuses it (tested). Agents watch card changes and re-seal to the new key; old envelopes still open with the old index, re-derived from the phrase. ML-DSA rotation (`MsgRotatePQCKey`) is followed automatically by the contract, which reads keys from the registry on every use; it also closes any EVM window (the relayer doesn't use one).

### Front-running and replay
- Batches: the epoch is the nonce (strictly `lastEpoch + 1`); the signature binds chain id and contract. Anyone may submit a batch; it can only do what the Oracle signed.
- Claims: a per-viewer nonce, incremented before the transfer; the recipient is always the viewer. A front-runner can only pay the viewer.
- Bid roots: keyed by committer, so copying an agent's root from the mempool does nothing.
- Reentrancy: a nonReentrant guard, and checks-effects-interactions on every transfer.

### Keys on the device
The secret phrase and profile are AES-256-GCM encrypted with a non-extractable WebCrypto key held in IndexedDB. This protects against copying storage to another device, not against malicious script running on the origin (XSS) or a compromised browser.

## 4. Testing
- `contracts/`: 37 Foundry unit and fuzz tests (bad and forged Oracle signatures, unproven or unregistered keys, wrong algorithm, replayed or skipped epochs, conservation, fee cap, escrow, daily budget, price cap, viewer daily cap, stolen classical key cannot claim, replayed or rebound claim signatures, bonds, slashing, refunds capped, challenges and their interplay with slashing, inactive precompiles, cross-VM note format) plus an exact-solvency invariant over random sequences.
- `packages/core/test`: auction maths, Merkle openings, tampered/wrong-purpose/wrong-AAD envelopes, stale cards after rotation, receipt signatures, and TypeScript vs. Solidity message encoding on anvil.
- `npm run e2e`, `npm run botfarm`: live on qorechain-diana.

## 5. Known limits
- Unlinkability is a crowd property: a batch with one viewer and one campaign links them. The Oracle batches by time; production should wait for a minimum crowd per batch.
- The arbiter and parameter owner is a single key in this build.
- Demo parameters (45 s holding period) favour judging speed over safety.
- QoreSeal is pre-1.0 (construction under external review), as is QoreSign.
