# How VeilAds was built with AI

VeilAds was built by one person working with an AI coding agent. The human owned the **problem, the idea, the rules and every product decision**. The agent, **Claude Code** (Anthropic, model Claude Opus 5.5, running in VS Code with a terminal), did the **research, design proposals, code, tests, on-chain testing, docs and the demo video**. It used its own testnet wallet the whole way through.

**Live app:** [veilads-qor.onrender.com](https://veilads-qor.onrender.com) · **Demo video:** [youtu.be/ZFZqwsxOOQQ](https://youtu.be/ZFZqwsxOOQQ) · **Code:** this repo

This file explains how that worked in practice: what each side did, how the AI's work was checked, where it went wrong, and what we would improve.

> **In the product itself there is no AI.** The auction, the attention scoring and the bot detection are plain, deterministic code. An AI helper for advertisers was built early on and then removed on purpose (see [step 8](#8-design-and-feedback-rounds)).

---

## At a glance

| | Human (project author) | AI agent (Claude Code) |
|---|---|---|
| **Problem and idea** | Spotted the problem, came up with the idea, wrote the brief | Asked clarifying questions, pointed out the open technical risks |
| **Spec** | Set the hard rules (privacy model, track requirements, "keep transactions minimal") | Turned the brief into a design, with decisions written down in [`docs/DECISIONS.md`](docs/DECISIONS.md) |
| **Code** | Reviewed it and steered | Wrote the contract, tests, shared library, 4 services, web app, scripts and ad generator |
| **Testing** | Tried the app by hand from both sides (viewer and advertiser) | Unit, fuzz and invariant tests; real-browser test scripts; repeated full runs on the QoreChain testnet with its own wallet |
| **Money** | Topped up the agent's testnet wallet when it ran low | Generated every key, signed and paid for every testnet transaction |
| **Docs and release** | Final review | README, audit notes, this file, CI, Docker, Render blueprint |
| **Demo video** | Gave the story and reviewed three cuts | Recorded the real app, wrote and voiced the script, edited the video |

Tools used: Claude Code (the only AI coding tool), Node.js, Foundry, Playwright with headless Chrome (driven by the agent), [Kokoro](https://github.com/hexgrad/kokoro) (an open text-to-speech model run locally, for the narration) and [Remotion](https://www.remotion.dev) (video). No paid AI APIs were used besides Claude Code.

---

## The workflow, step by step

### 1. The problem and the idea (human)

The author started from a plain observation. Social apps and ad networks quietly collect everything about you: what you watch, what you like, how long you pause. That profile is sold in ad auctions every second, and you never see a cent of it. There is also a second, newer problem. Encrypted data that leaks or gets copied today can be stored and **decrypted later by a quantum computer** ("harvest now, decrypt later"). So even "encrypted" profiles are not safe for long.

The idea was to flip the deal:

- the viewer gets **paid** for real attention;
- the interest profile **never leaves the viewer's phone**;
- everything that does travel is protected with **post-quantum** cryptography on QoreChain.

The author wrote this up as a build brief: [`docs/BRIEF.md`](docs/BRIEF.md). It covers the product, the hard rules (marked MUST), the privacy model, the hackathon track requirements and a list of open questions. That brief was the agent's starting point and its contract.

### 2. From brief to spec (together)

Before writing any app code, the agent read the official QoreChain docs and workshop material: key registration, QoreSeal, QoreSign, the EVM precompiles, the cross-VM and EVM-window references. It also read the type definitions of the published `@qorechain/*` npm packages, so it used the real function names instead of guessing them.

It then listed what could sink the project and proposed testing those things first. The author agreed. Every design choice from then on was written down with its reason in [`docs/DECISIONS.md`](docs/DECISIONS.md), so a reviewer can see *why* the code looks the way it does, not just *what* it is.

### 3. Prove the risky parts first (AI, on the real testnet)

Five "spikes" (small throwaway experiments) were run before the real build. All five were run by the agent against `qorechain-diana`:

| Question | What the agent found |
|---|---|
| Can post-quantum encryption (QoreSeal, ML-KEM-1024) run **inside a browser**? | Yes, with no workarounds. Sealing takes about 12 ms and opening about 8 ms in Chrome. |
| Can a browser make an **ML-DSA-87** signature that the chain's `pqcVerify` accepts? | Yes. It returns `true`, and `false` if one character of the message changes. |
| How can our servers call the contract without leaving an EVM window open? | `MsgCrossVMCall`, hybrid-signed. Confirmed with a real transaction. |
| Can a brand-new user with **0 QOR** register their keys? | Yes, with a fee grant that can only pay for key registration. Confirmed on chain. |
| Do the precompiles work when called from a deployed contract? | Yes. A real signature passes and a forged one reverts. |

Raw results are in [`docs/spikes/`](docs/spikes/). These answers shaped the architecture: the auction could safely run on the device, and viewers would never need an EVM window.

### 4. Architecture (AI proposed, human approved)

![How VeilAds works](docs/img/architecture.png)

The agent proposed one contract (all money movement in one place, so it can be checked as a whole), four small services and an app where the auction runs on the viewer's device. The author checked it against the privacy rules in the brief: the relay only ever sees ciphertext, and the oracle never sees a profile. Then they approved it.

### 5. Contract and tests (AI)

The agent wrote `VeilAdsMarket.sol` and its Foundry tests. There are **38 tests**: unit tests, fuzz tests, and an **invariant test** that checks after thousands of random actions that the contract always holds exactly what it owes. The chain's post-quantum precompiles were replaced by local stand-ins in tests, so every path, including forged signatures, could be tested offline.

While reviewing its own work, the agent found and fixed real bugs before they reached the chain:

- a path where a slashed bot's money could be **refunded twice** (fixed, then covered by the invariant);
- a fee rule that the attention bonus could push past its limit (fixed by making weak attention *cheaper* for advertisers instead);
- an underflow that could have **locked claims** after a bond was released;
- a race in the oracle between earnings maturing and slash refunds.

The contract was then deployed through a short EVM window that was closed again straight away.

### 6. Shared library, services and app (AI)

- **Shared library:** accounts, the auction, Merkle proofs, receipts, sealing and hybrid transactions. Its 13 tests include tampered and wrong-purpose envelopes, stale key cards, and a check that the TypeScript and Solidity encodings match byte for byte.
- **Four services:** relay, Attention Oracle with watchdog, relayer, bidder agents.
- **Web app:** a viewer app with a Reels-style feed, the Campaign Studio for advertisers, and a judge mode.
- **Ad generator:** 6 animated ads plus 4 live-action ads built from free stock footage. All brands are fictional.

### 7. Testing on the real chain, with the agent's own wallet

This is the part we are proudest of. **The agent did not only write code. It used the product the way real people would, on the live testnet, with its own money.**

- **Its own wallet.** The agent generated a separate testnet key for every role: treasury, oracle, relayer, advertisers, bidder agents and a fake "bot farm". The keys stay in a local `.env` that is never committed. Once the faucet had funded the treasury, the agent signed and paid for **every** transaction itself. When the wallet ran low, the author sent 15 QOR to the agent's account, and the agent kept going.
- **Full lifecycle runs** (`npm run e2e`). Each run creates a brand-new viewer with 0 QOR, registers its post-quantum keys through a fee grant, opens sealed bids, watches ads, answers questions, waits for an oracle batch to settle on chain, then cashes out with an ML-DSA-87 signature.
- **An attack on itself** (`npm run botfarm`). One wallet funds three bot accounts, the bots farm views, and the watchdog flags them. On chain, their earnings are slashed and the advertisers get refunded (10.1 mQOR, epoch 8).
- **A real browser, driven like a person.** Scripts in [`scripts/dev/`](scripts/dev/) open headless Chrome and click through the app. One run covers swipe topics → watch → answer → cash out, timed at keys on chain in 12 s, first ad at 17 s and cashed out at 94 s. Another creates and funds a campaign in the Studio, and another scrolls the feed for minutes, answering every question and recall card.
- **Everything checked on the explorer**, not just in our own logs.

![Campaign created from the Studio](docs/img/explorer-0.jpg)
*A campaign funded from the Campaign Studio, through an EVM window scoped to our contract only.*

![Settlement batch on the explorer](docs/img/explorer-1.jpg)
*A settlement batch: the relayer calls the contract with `MsgCrossVMCall` (cosmwasm → evm). The contract checks the oracle's ML-DSA-87 signature with `pqcVerify`.*

![Viewer cash out on the explorer](docs/img/explorer-2.jpg)
*A viewer cashing out. The payout is authorised by the viewer's ML-DSA-87 signature, and the relayer pays the gas.*

**By the numbers (all on `qorechain-diana`):**

| | |
|---|---|
| Settlement batches posted and verified on chain | **41** (every one ML-DSA-87 signed, checked by `pqcVerify`) |
| Campaigns created | **12** (10 by the seed script, 2 by clicking through the Studio) |
| Transactions recorded with hashes in [`deployments/diana.json`](deployments/diana.json) | **77+** |
| Foundry tests / shared library tests | **38 / 13**, all passing |
| Brand-new viewer: first tap → cashed out | **about 94 s** in a real browser |

The final check before release was one more full run on testnet. It created a new viewer, settled batch epoch 41 (`8743021F…0FCE5E`) and cashed out. The hashes are in the README.

### 8. Design and feedback rounds

The author used the app from both sides after each round and sent back direct feedback. Some of the changes that came out of it:

- **Feed variety.** The author noticed the same two ads alternating. The agent traced it to the auction always picking the same top bidders and added a "not in your last 3 reels" rule plus a frequency cap that counts ads already queued.
- **Running costs.** In testing, the relayer wallet drained much faster than expected, because the oracle posted a batch almost per view. The agent moved to batching every 25 s and turned off an optional cross-VM note by default. That brought a batch to about 0.09 QOR. It matters because the author wanted to keep testnet QOR spending small.
- **Real ads.** The author asked for real brand ads (shoe brands and the like). The agent declined to download copyrighted ads and instead built live-action ads with fictional brands from free-licence stock footage. The author kept both the cartoon and the live-action ads.
- **The AI helper was removed.** An early Studio feature used an LLM to suggest audiences and draft questions. The author decided it wasn't needed, and the agent removed it completely, so no advertiser or viewer data ever goes to a model.
- **Small things testing caught.** Ad posters that didn't show (a React style conflict). Explorer links that opened mainnet instead of testnet. An advertiser account missing its post-quantum key. A `typecheck` script pointing at files that didn't exist (caught during release prep).

### 9. Security thinking

The agent wrote [`docs/AUDIT.md`](docs/AUDIT.md), a plain threat model. It covers a lying client, bot farms using vision models, trust in the oracle, the relay, key rotation and front-running. It is honest about limits. For example, **no app can prove a human watched**, so VeilAds makes bot farms **unprofitable and visible** instead: bonds, caps, holding periods, a watchdog and on-chain slashing.

### 10. Release: CI and deployment

- **GitHub Actions** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs on every push and pull request: typecheck, library tests, web build, the Foundry suite, and a Docker image build.
- **Docker** image for the whole stack (four services plus a gateway that serves the app), built and checked locally.
- **Render blueprint** ([`render.yaml`](render.yaml)) for one-click deployment, now live at [veilads-qor.onrender.com](https://veilads-qor.onrender.com). A fresh server starts with the same campaigns as the testnet run, using a public snapshot in [`deployments/bootstrap/`](deployments/bootstrap/) that holds only ciphertext and public metadata, no keys.
- All work was committed locally and tested locally, then pushed to GitHub once, at release.

### 11. The demo video (short version)

The agent recorded the **real app** (no mock-ups) with a scripted browser. It added a visible cursor and human-speed typing, so the recording looks like a person using it. It also recorded the explorer pages for the real transactions. It wrote the script, generated the voice locally with Kokoro, and edited everything in Remotion, including the animated intro, the architecture scene and the contract registry. The author reviewed three cuts and asked for a shorter video, smaller one-line captions and a different colour palette, and each round was applied.

![Contact sheet of the demo video](docs/img/video-contact-sheet.jpg)

---

## How we kept the AI honest

- **Proof over claims.** Every number in the README (timings, gas, costs) was measured in a real run, and every on-chain claim links to a transaction.
- **Test before deploy.** Contract changes went through the Foundry suite, including the solvency invariant, before touching the chain.
- **Spikes before decisions.** Unknowns were tested on the real testnet first, never assumed.
- **Decisions written down.** [`docs/DECISIONS.md`](docs/DECISIONS.md) records why, so mistakes are easy to spot.
- **Secrets stay local.** Keys live only in a gitignored `.env`, and the agent checked this before every commit.
- **The human stayed in charge** of anything with outside effects: spending real tokens beyond tests, pushing code, and anything published.

## Where the AI fell short (and what we'd improve)

Being honest about this is part of building well:

- **Costs weren't modelled up front.** Posting a batch almost per view looked fine on paper, but it drained the relayer in practice. Load and cost testing should have come earlier.
- **Some work was thrown away.** The Studio AI helper was built and then removed. Asking "do we need this?" earlier would have saved the time.
- **Small slips that testing caught late:** wrong explorer network in links, a broken `typecheck` script, missing posters. All are fixed now, and CI now guards the script.
- **The first video cut ran long** (4:24) and its captions were too big. The human caught both.
- **Product limits we know about:**
  - The Attention Oracle is still one trusted party. The plan is a 2-of-3 committee, which multi-recipient QoreSeal envelopes make easy.
  - Standing bids grow with advertisers × viewers. The scale path (cohort keys, epoch re-sealing, a sharded relay) is designed in [`docs/DECISIONS.md`](docs/DECISIONS.md) but not built.
  - Demo timings (a 45 s holding period) favour judging speed over real-world safety.

## In short

The human brought the problem, the idea and the judgement. The AI did most of the engineering, and **it checked its own work on the real chain, with its own wallet**, rather than stopping at "it compiles". That split let one person ship a complete post-quantum product: contract, services, app, tests, CI, deployment and video.
