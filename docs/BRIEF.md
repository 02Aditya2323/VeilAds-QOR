# VeilAds v2: Build Brief

> **For Claude Code.** This brief describes *what* to build and *why*. Visual design, component structure, libraries, styling and copy are up to you. Sections marked **MUST** are hard constraints set by the hackathon rules or by the core idea. Everything else is guidance. Where you find a better approach, take it, and note the decision in `docs/DECISIONS.md`.

---

## 1. The product in one paragraph

**VeilAds is an ad network that pays you for your attention and never learns who you are.** Viewers scroll a short-form, Reels-style feed of ads, and every ad they genuinely watch earns them a small amount of QOR. Their interest profile is built and stored **only on their own device**. Advertisers send **sealed, post-quantum-encrypted bids** to each viewer, and the auction runs **inside the viewer's browser**. Advertisers pay only for **verified human attention**, which is checked by fun in-feed "attention moments" and backed by economic bot defences. QoreChain provides post-quantum encryption to addresses (QoreSeal, ML-KEM-1024), post-quantum signatures (ML-DSA-87, checked on chain by `pqcVerify`), and settlement.

**Pitch line:** *"Ad companies harvest your profile today. On any other chain it can be decrypted after Q-Day. VeilAds never puts it on the network at all, and pays you instead."*

**Hackathon:** QoreChain "Build Before Q-Day". **Track: Encrypted Apps.** Also aiming for: Quantum Campus (students), Best AI-Native, Regional Asia-Pacific, and Top-Quality.

---

## 2. Hard constraints (MUST)

**Hackathon rules**
- A fresh public GitHub repo under MIT or Apache-2.0. Only commits from 4 Nov 2026 onward count. The original VeilAds (Fhenix/FHE) is the *idea* only; don't copy its code. Credit any libraries and kits in the README.
- The submission needs a README, a video of at most 3 minutes, and **the testnet addresses used**.
- If you use any starter kit (e.g. the official workshop examples), keep it in its own folder and name it in the README. Jurors check this by hand.
- Add `AI_USAGE.md`, describing how AI tools were used to build the project (required for the Best AI-Native award).

**Encrypted Apps track requirements**, each of which must be visibly satisfied:
1. **ML-KEM-1024 encryption.** Use QoreSeal (hybrid ML-KEM-1024 + X25519).
2. **Registered recipient keys.** Every viewer registers their ML-KEM key on chain (`MsgRegisterKEMKey`).
3. **ML-DSA key binding.** Senders verify the recipient card, which binds the ML-KEM key to the account's ML-DSA key, before sealing.
4. **Client-side encryption and decryption.** Bids are sealed by advertiser agents and opened **in the viewer's browser**. No server ever sees a plaintext bid or profile.

**Core-idea invariants**
- The viewer's interest profile **never leaves the device**, unencrypted or otherwise. No exceptions, including analytics.
- Advertisers never see other advertisers' bids or targeting.
- Advertisers never see individual viewers; their dashboards show aggregates only.
- Payouts are in native **QOR**. Show small amounts in **mQOR** (1 mQOR = 0.001 QOR).
- The project must work end to end on testnet **`qorechain-diana`**, with real transaction hashes in the README.

---

## 3. Who uses it, and what they experience

### 3.1 Viewer (the main experience; mobile-first)

**UX principles:**
- Make it feel like a fun consumer app, not a crypto dApp.
- Nothing blocks the scroll.
- Verification should feel like part of the content.
- Crypto words (keys, envelopes, signatures) stay behind an optional "how this works" layer.

1. **Onboarding (under about 30 seconds)**
   - Create an account in one tap. Generate the keys and secret phrase in the browser and offer a backup.
   - Swipe yes or no on topic cards (gaming, fitness, travel…) to seed the profile.
   - Behind the scenes, the account is funded (judge mode / relayer) and the ML-DSA-87 key and ML-KEM-1024 key are registered on chain, with a recipient card.
   - Show the user a friendly "Your private vault is ready" moment, not transaction noise.

2. **The Feed (Reels-style)**
   - Vertical, full-screen, swipeable short video ads, played one after another.
   - A live earnings counter ticks up when a view is verified (e.g. "+0.4 mQOR").
   - Streaks and an **attention multiplier** are visible and feel rewarding.
   - Light controls: "more like this", "not for me", skip. These feed the on-device profile.

3. **Attention moments (bot protection that feels like a game).** There are two kinds, mixed into the feed at random:
   - **Advertiser questions.** Advertisers write their own questions with answers when they create a campaign, e.g. "What colour was the shoe?" or "What's the offer code?". These show as an overlay near the end of the ad, or as a quick card right after it. One tap to answer.
   - **Recall cards.** Every few reels, at random, a poll-style card appears: "Which of these did you see 2 reels ago?" (pick from thumbnails), or "Tap the brand you just watched."
   - Correct answers grow the streak and multiplier. Wrong or impossibly fast answers lower the attention score.
   - Never punish a single miss harshly. The aim is a statistical signal, not a gotcha.
   - Make these moments delightful: snappy animations and instant feedback.

4. **"What Veil knows about you"**, the trust screen and **the key demo moment**.
   - Shows the on-device profile as editable topic scores.
   - A clear statement that this never leaves the device.
   - Buttons to edit or wipe.
   - Optionally, a "prove it" panel showing that the network only ever saw sealed envelopes and fingerprints.

5. **Earnings wallet**
   - Pending vs. unlocked balance, and the countdown of the holding period.
   - The **earnings bond** meter (see §4.4).
   - Daily cap progress.
   - A **Cash out** button that pays out all unlocked earnings in one batch.
   - Lifetime stats.

6. **Optional browser extension ("Boost my matches")**
   - Strictly opt-in, from settings.
   - Turns browsing history into topic scores **locally**, never sending URLs anywhere.
   - Merges the scores into the on-device profile.
   - Stretch goal; build it last.

### 3.2 Advertiser: Campaign Studio

1. **Create a campaign** (a few simple steps):
   - Upload a short video creative.
   - Describe the product. An **AI assistant suggests the target audience** as topic weights, which the advertiser can adjust.
   - Set the daily budget, total budget and maximum price per view (in QOR).
   - Write **1–3 attention questions** with answer options and the correct answer, or have the AI draft them from the creative description.
2. **Fund the campaign.** Escrow is deposited into the market contract.
3. **A bidding agent** runs automatically for each advertiser, sealing standing bids to viewers within budget (see §5.3).
4. **Dashboard (aggregates only):**
   - Verified views.
   - Spend.
   - Effective cost per verified view.
   - Win rate.
   - **Brand-recall %**, taken from attention-question correctness. This turns bot protection into a feature advertisers value.
   - Fraud prevented: views rejected and bonds slashed.
   - There are no user lists. Say so proudly in the UI.

### 3.3 Judge mode (MUST for the demo)

- One click gives a judge a pre-funded, pre-registered viewer and a sample advertiser.
- Several seeded campaigns with real video creatives are already live, with bidding agents running.
- A judge must be able to watch ads, answer attention moments and cash out **within 2 minutes, with no wallet setup**.
- A "bot farm" demo button (or script) that spins up many fake accounts funded from one wallet, so the judge can watch the watchdog flag them and slash their bonds.

---

## 4. Mechanics

### 4.1 On-device profile
- About 25 topic scores in [0, 1], from a fixed taxonomy shared with advertisers.
- **Sources:** swipe onboarding (initial), in-feed behaviour (watch-through, skips, "more like this"; the main signal), and the optional extension.
- Stored encrypted in browser storage, and never sent anywhere.
- Each settlement epoch, the device computes a **profile commitment** (hash with salt), kept for disputes (§4.5).

### 4.2 The auction (runs in the viewer's browser)
- Each sealed bid contains: campaign id, targeting vector, max price per view, the creative reference, attention-question payload (options only, **never the correct answer**), and a salt.
- **Score:** `score = maxPrice × relevance(profile, targeting)`, where relevance is a similarity in [0, 1].
- **Winner** = highest score. It must also pass the per-campaign frequency cap, have budget left, and not have been dismissed by the viewer.
- **Price (generalised second price):** the winner pays what it needed to beat the runner-up, i.e. `runnerUpScore / winnerRelevance`, capped at its own `maxPrice`. If there's no runner-up, use a reserve price.

### 4.3 Earnings
- `viewerEarning = clearingPrice × viewerShare × attentionMultiplier`.
  - `viewerShare` is about 70%. The rest goes to the protocol treasury, or to a publisher later.
  - `attentionMultiplier` ranges from about 0.5× to 1.5×, from recent attention-moment performance and streaks.
- Unverified views earn **nothing**.
- Earnings are **pending** for a holding period (production: days; demo: minutes), then **unlocked**.
- **Daily earning cap** per account, and a **frequency cap** per campaign per viewer.

### 4.4 Bot protection, in layers
Be honest in the docs: **no client-side check can prove a human watched.** The client is controlled by the user, so a determined bot with a vision model can pass checks. Layers 1–2 make automation harder and produce an attention signal. Layers 3–5 make bot farms **unprofitable and detectable**.

1. **View-quality signals, collected on the device.** The tab is visible and focused, the video is in view and played at normal speed without skipping ahead, and there's real interaction. The device bundles these into the view receipt.
2. **Attention moments, verified off-device.**
   - The correct answers to advertiser questions are **never sent to viewers**.
   - At campaign creation, the advertiser seals the answer key to the **Attention Oracle** (§5.4) and commits a fingerprint of it on chain, so the answers can't be changed later.
   - Viewers seal their answers to the Oracle, which scores them.
   - Recall-card answers are scored the same way.
3. **Earnings bond, with no upfront payment.**
   - The first earnings of each account (e.g. the first N mQOR) are locked as a refundable bond.
   - The bond is slashed if the account is flagged.
   - A new account must "earn its way in", so mass-creating accounts is costly without asking real users to deposit anything.
4. **Caps and holding period.** A daily cap per account, a frequency cap per ad, and delayed unlocks.
5. **Watchdog.**
   - It looks for bot-farm patterns during the holding period:
     - Accounts funded from the same wallet (visible on chain).
     - Bursts of new accounts.
     - Identical timing.
     - Answers that are too fast or too perfect.
     - Correlated behaviour across accounts.
   - Flagged accounts lose their pending earnings and bond. Advertisers are refunded.
   - Everything about the watchdog's actions is logged and explainable in the advertiser dashboard ("fraud prevented").
6. **Gate on post-quantum keys.** Only accounts with a registered ML-DSA-87 key whose `possessionProven` is **true** can earn.

### 4.5 Integrity and disputes
- Because the auction runs on an untrusted device, **a viewer can never be paid more than the winning advertiser's own committed `maxPrice`**, and never more than the caps allow. This bounds the damage from a lying client.
- Each sealed bid has an on-chain commitment. The viewer's sealed receipt includes the openings needed to check the claimed winner and runner-up against those commitments.
- The profile commitment is kept for disputes and opened only if an advertiser disputes. Document this as a design decision, and implement it if time allows.

---

## 5. Architecture

### 5.1 Components

```
 Viewer browser (PWA)                     Advertiser browser (Campaign Studio)
 ├─ keys (ML-DSA-87, ML-KEM-1024)         ├─ campaign creation + funding
 ├─ on-device profile (encrypted)         └─ dashboard (aggregates)
 ├─ opens sealed bids (QoreSeal)                     │
 ├─ local auction + feed + attention UI              ▼
 └─ seals receipts/answers → Oracle        Bidder agents (Node, one per advertiser)
            │                              ├─ watch new KEM registrations
            ▼                              ├─ verifyRecipientCard → sealToAddresses
   Envelope relay (dumb storage)  ◄────────┤   (standing bids per viewer)
            │                              └─ commit bid fingerprints on chain
            ▼
   Attention Oracle / Clearinghouse (Node)
   ├─ opens receipts + answers + answer keys
   ├─ verifies bid openings vs commitments
   ├─ watchdog (bot-farm detection)
   └─ posts ML-DSA-signed netting batches ──► VeilAds contracts (QoreChain EVM, diana)
                                              ├─ campaign escrow + commitments
   Relayer (gasless UX) ─────────────────────►├─ batch settlement (pqcVerify)
                                              ├─ claims / cash-out (pqcVerify)
                                              └─ (stretch) cross-VM receipt
```

### 5.2 Keys and identity
- Each viewer and advertiser account has a classical key, an **ML-DSA-87** key and an **ML-KEM-1024** key, all derived in the client from one secret phrase. QoreSeal exposes `deriveSealKeys({ mnemonic, index })`.
- **Registration:** the ML-DSA-87 key is registered with proof of possession. That's the only transaction the chain accepts signed by the classical key alone. Then the ML-KEM key is registered via `MsgRegisterKEMKey`, signed with both keys.
- **The recipient card** (`signRecipientCard`) binds the keys. Senders **must** call `verifyRecipientCard` before sealing.
- Key rotation exists (`rotate` → key index 1). Handle it gracefully: bidder agents re-check cards and re-seal.

### 5.3 Pre-sealed standing bids (so the feed loads instantly)
- Bidder agents watch for newly registered viewers via the KEM lookup endpoint `GET /qorechain/pqc/v1/kem/<address>`.
- For each eligible viewer, the agent seals a standing bid with `sealToAddresses({ rest, chainId, purpose, recipients, plaintext })`, using a purpose string such as `veilads-bid-v1`.
  - The purpose is bound into the envelope, so envelopes can't be replayed in another context.
- Envelopes go to the **envelope relay**: content-addressed and dumb, since it only ever holds ciphertext. A bid **fingerprint/commitment** goes on chain, batched per campaign (e.g. a Merkle root) to keep transaction count low.
- The viewer's browser fetches its envelopes, opens them with `open({ chainId, purpose, envelope, keys })`, and runs the auction locally.
- Re-seal when a campaign changes (budget, targeting, creative) or a viewer rotates keys.
- **Scale note for the docs:** standing bids are O(advertisers × viewers). That's fine for the hackathon. Describe a production path, e.g. epoch-based re-sealing, cohort keys or a sharded relay.
- **Optional:** fund each bidder agent's gas wallet through QoreChain's agent spending rules, with per-payment and daily limits, so a compromised agent can't drain the advertiser.

### 5.4 Attention Oracle / Clearinghouse (privacy-preserving settlement)

**Privacy problem to avoid:** if every view settled on chain as "campaign X paid viewer Y", the public ledger would gradually reveal each viewer's interests.

**Design:** viewers seal their view receipts to the Oracle with QoreSeal. Each receipt is ML-DSA-signed and contains the bid openings, quality signals and attention answers. Advertisers seal their answer keys to the Oracle at campaign creation.

**What the Oracle does each epoch:**
1. Checks the receipt signatures against `pqcKeyStatus`, checks bid openings against the on-chain commitments, and scores the attention answers.
2. Runs the watchdog.
3. Posts **one netting batch**:
   - Per-campaign **debits** (a total spend per campaign).
   - Per-viewer **credits** (a pending earning per viewer).
   - **The two lists are not linked to each other** on chain.
   - Plus a Merkle root of the accepted receipts, for audit.
4. Signs the batch with its **ML-DSA-87** key.

**What the contract checks:**
- The Oracle signature, via `pqcVerify`.
- Conservation: total credits plus protocol fee ≤ total debits.
- Each debit ≤ that campaign's escrow and daily budget.
- Each credit ≤ that viewer's daily cap.
- Pending credits unlock only after the holding period.
- An advertiser can **challenge** a batch during the holding period.

**Trust model (document honestly in `docs/AUDIT.md`):**
- The Oracle is trusted for **privacy of view-to-viewer links** and for **fair scoring**.
- It is **not** trusted for custody: the contract enforces escrow, caps and conservation.
- It **never** sees viewer profiles.
- Roadmap: a 2-of-3 committee. Multi-recipient QoreSeal makes this natural, since one envelope can be sealed to all members.

### 5.5 Contracts (QoreChain EVM, testnet `qorechain-diana`)
Split the contracts however you think best. They need to cover:
- **Campaigns:** create/fund/top-up/pause/withdraw remaining escrow. Store the commitments for bids and for the answer key.
- **Settlement:** accept Oracle netting batches, verified with `pqcVerify`. Enforce conservation, caps and the holding period. Support challenges.
- **Claims:** a viewer cashes out unlocked earnings. Authorise it with the **viewer's ML-DSA-87 signature, verified by `pqcVerify`**, so a stolen classical key can't claim. The relayer submits the transaction and pays gas, and funds go to the viewer.
- **Bonds:** the earnings bond is locked from first earnings and slashed via a flagged entry in a settlement batch.
- **Signed messages** must bind a fixed tag, the chain id, the contract address, the recipient, the amount and a nonce. Follow the `QDayVault.sol` pattern from Workshop 2.
- Before trusting a key, **require `possessionProven == true`**, not just `registered`.
- **Check the return length** before decoding precompile results. Inactive precompiles return `0x`.
- **Never send value to precompile addresses.**
- **Tests:** Foundry, using `vm.etch` stand-ins for the precompiles, as the workshop tests do.
- **Stretch (cross-VM):** after each settled batch, call the bridge to write a note to the governance-approved `qday-receipts` Native contract, e.g. `veilads epoch 42 root 0x…`. The note must be 1–140 printable characters, with no `"` or `\`. It's atomic with the EVM transaction.

### 5.6 Off-chain services
- **Relayer:** submits viewer claims and Oracle batches, and sponsors gas for judge-mode onboarding. Rate-limit it.
- **Bidder agents:** one process per advertiser (or one multi-tenant service). Seals and re-seals standing bids and commits fingerprints.
- **Envelope relay:** stores and serves ciphertext by viewer address. Simple, and holds no secrets.
- **Attention Oracle + Watchdog:** as in §5.4.
- **AI assistant** (advertiser side): suggests audience topic weights and drafts attention questions from the product description. **This is the only place an LLM touches data, and it sees only the advertiser's own inputs.**

### 5.7 Privacy model (put this table in the README)

| Party | Learns | Never learns |
|---|---|---|
| Public chain | Campaign escrow and total spend; viewer earnings totals; commitments | Profiles, bids, targeting, which viewer saw which ad |
| Advertiser | Aggregate views, spend, recall % | Any viewer's identity or profile; competitors' bids |
| Envelope relay | Ciphertext sizes and recipients | Any plaintext |
| Attention Oracle | Which viewer verified which views; answer correctness | Profiles (never sent) |
| Viewer's device | Everything about itself; bids sealed to it | Other viewers' anything |

---

## 6. QoreChain integration map and official references

| Requirement / feature | Where in VeilAds |
|---|---|
| ML-KEM-1024 (QoreSeal hybrid) | Standing bids; receipts and answers sealed to the Oracle; answer keys sealed to the Oracle |
| Registered recipient keys (`MsgRegisterKEMKey`) | Every viewer at onboarding; the Oracle's own key |
| ML-DSA key binding (recipient cards) | `verifyRecipientCard` before every seal |
| Client-side enc/dec | Agents seal; the viewer's browser opens |
| ML-DSA-87 + `pqcVerify` (`0x…0a01`) | Oracle batch signatures; viewer cash-out authorisation |
| `pqcKeyStatus` (`0x…0a02`) | Earning eligibility (`possessionProven`), batch checks |
| Hybrid-signed native txs | Registration and native transfers |
| Scoped EVM window | Minimised via the relayer, which sends the EVM transactions for viewers |
| Agent spending rules | (Optional) bidder-agent gas budgets |
| CrossVM bridge (`0x…0901`) + `qday-receipts` | (Stretch) per-epoch settlement receipt |
| `@qorechain/mcp` (read-only) | (Optional) the AI assistant reads chain state safely |

**Official docs and code. Read these first, and always prefer them over assumptions.**
- Hackathon portal, rules, prizes, FAQ: https://build.qorechain.io (`/prizes`, `/rules`, `/faq`)
- Workshop hub: https://docs.qorechain.io/build-before-qday
- Workshop 2 (ML-DSA registration, scoped EVM window, `pqcVerify` vault, agent spending rules, MCP): https://docs.qorechain.io/build-before-qday/workshop-2
- Workshop 3 (**QoreSeal**: ML-KEM to addresses, recipient cards, cross-VM): https://docs.qorechain.io/build-before-qday/workshop-3
- Key binding: https://docs.qorechain.io/build-before-qday/key-binding
- EVM precompiles: https://docs.qorechain.io/developer-guide/evm-precompiles
- Cross-VM reference: https://docs.qorechain.io/developer-guide/cross-vm-reference
- Authenticators (spending rules): https://docs.qorechain.io/sdk/guides/authenticators
- Faucet and dashboard: https://docs.qorechain.io/dashboard/faucet
- Contract auditor: https://docs.qorechain.io/dashboard/contract-auditor
- Example code: https://github.com/qorechain/build-before-qday (`workshop-2`, `workshop-3`)
- npm: `@qorechain/qoreseal`, `@qorechain/qoresign`, `@qorechain/mcp`, `@qorechain/qore-cli`

**Facts confirmed from the docs (re-check if anything fails):**
- **Networks:** testnet `qorechain-diana` (EVM chain id 9800); mainnet `qorechain-vladi` (9801) has no precompiles active.
- **REST:** testnet `https://api-testnet.qore.host`.
- **Live precompile list:** query `/cosmos/evm/vm/v1/params` → `active_static_precompiles`.
- **Sizes:** ML-DSA-87 public key 2,592 bytes, signature 4,627 bytes, algorithm id 1. ML-KEM-1024 public key 1,568 bytes.
- **Gas:** `pqcVerify` costs 25,000 + 8 per input byte (about 85–90k total).
- **QoreSeal envelopes:** about 1.7 KB for a short message; bound to their `purpose` string; any bit change fails with `DECRYPTION_FAILED`; can be sealed to several recipients at once.
- **EVM window limits are small:** the workshops quote 600 blocks / 3 txs / 2 QOR and 1,200 blocks / 6 txs / 3 QOR. Design so that viewers and the demo never depend on many EVM transactions per window.

---

## 7. Day-1 spikes (resolve before building on top of them)

1. **QoreSeal in the browser.** The workshop uses it from Node. Confirm `@qorechain/qoreseal` bundles for the browser (Vite or similar, with any polyfills). If it can't, find the cleanest fallback that still keeps decryption on the viewer's device, and record the decision.
2. **ML-DSA-87 signing in the browser**, for receipts and claims. Use QoreSign if it runs in the browser, or a well-known audited library such as `@noble/post-quantum`. Make sure signatures verify with `pqcVerify` on diana.
3. **Relayer lane.** Confirm how a relayer account sends EVM transactions: does it need a scoped window, and with what limits? Design around the answer.
4. **Registration flow from a web app**, including how a brand-new account gets its first QOR for fees (faucet vs. relayer sponsorship in judge mode).
5. **Precompile behaviour on diana.** Make one real `pqcVerify` and one `pqcKeyStatus` call from a deployed contract early, to catch encoding issues.

---

## 8. Build plan (phases with exit criteria)

Work in vertical slices. A thin end-to-end flow on testnet beats polished parts that don't connect.

1. **Foundations**
   - Set up the monorepo (contracts, web, services) with licence, README skeleton and `docs/`.
   - Resolve the spikes in §7.
   - *Exit:* a browser can create keys, register on diana, and open an envelope sealed by a Node script.
2. **Contracts**
   - Campaigns, settlement, claims and bonds, with Foundry tests (precompile stubs).
   - Deploy to diana.
   - *Exit:* the tests pass, and a scripted batch settles plus one claim is paid, verified via `pqcVerify`.
3. **Agents + relay**
   - Bidder agents seal standing bids to registered viewers, and commitments are on chain.
   - *Exit:* a new viewer receives envelopes from several seeded campaigns within seconds of registering.
4. **Viewer app (the hero)**
   - Onboarding swipe, Reels feed, local auction, attention moments (advertiser questions + recall cards), "What Veil knows", and the earnings wallet.
   - *Exit:* a judge can watch, answer and see earnings accrue.
5. **Oracle + watchdog + cash-out**
   - Sealed receipts, scoring, netting batches, the holding period, and the bot-farm demo with slashing.
   - *Exit:* end to end, watch → verified → settled → unlocked → cashed out, with real transaction hashes.
6. **Campaign Studio**
   - Create, fund, the AI audience suggestions and question drafting, and the aggregates dashboard.
   - *Exit:* a new campaign created in the UI shows up in a viewer's feed.
7. **Polish and submission**
   - Judge mode, docs, threat model, video, and a deployed demo.
   - *Stretch (only after everything above works):* the extension, the cross-VM receipt, the publisher widget.

---

## 9. Testing and verification
- **Contracts:** Foundry unit tests and edge cases:
  - Conservation violations, cap breaches and replayed nonces.
  - Bad Oracle signatures, unproven keys, and challenges.
- **Crypto:**
  - Tampered envelopes fail to open.
  - A wrong-purpose envelope fails.
  - A stale recipient card after rotation is refused.
- **End-to-end script:** one command runs the full lifecycle on diana and prints the transaction hashes for the README.
- **Bot-farm script:** creates N accounts funded from one wallet, shows them flagged and slashed, and shows the advertiser refunded.
- **"Stranger test":** someone who has never seen the project follows the README and judge mode successfully.

---

## 10. Submission checklist
- [ ] Public repo, MIT/Apache-2.0, fresh history from the fest period.
- [ ] README: pitch, screenshots or GIFs, judge-mode link, architecture diagram, privacy table (§5.7), **testnet addresses and transaction hashes**, and credits for kits and libraries.
- [ ] `docs/AUDIT.md`: the post-quantum design (what's ML-KEM, what's ML-DSA, where `pqcVerify` runs), the **threat model** (lying client, bot farms with vision models, Oracle trust, relay, key rotation, front-running), mitigations, and known limits.
- [ ] `docs/DECISIONS.md`: notable design choices and the spike outcomes.
- [ ] `AI_USAGE.md`.
- [ ] A video of at most 3 minutes:
  1. The problem.
  2. The viewer flow: swipe → feed → attention moment → "What Veil knows" → cash out, showing a real transaction.
  3. Advertiser studio and dashboard.
  4. The bot-farm demo.
  5. Why QoreChain and post-quantum.
- [ ] A deployed demo, with judge mode working.

---

## 11. Out of scope (say so in the docs; don't build)
- Real fiat payouts, KYC, or real-world identity.
- Full production scaling of standing bids (describe the path, don't build it).
- A trustless replacement for the Oracle (document the 2-of-3 committee roadmap).
