// Bidder agents: one agent identity (its own account and keys) per advertiser.
//
// Each agent:
//  - reads its advertisers' campaign configs, sealed to the agent with QoreSeal
//    (targeting and price never leave the advertiser/agent pair in plaintext);
//  - discovers registered viewers (cards on the relay), and verifies every card
//    against the chain (ML-KEM key in the KEM registry, proven ML-DSA-87 key)
//    before sealing anything to it — verifyRecipientCard, every time;
//  - seals one standing bid per (campaign, viewer) with purpose `veilads-bid-v1`,
//    uploads the envelopes to the relay and commits the round's Merkle root on
//    chain (commitBidRoot), so the Oracle can check bid openings later;
//  - re-seals when a campaign changes or a viewer rotates keys.
//
// Scale note: standing bids are O(advertisers x viewers); see docs/DECISIONS.md.
import crypto from "node:crypto";
import {
  buildRound,
  callMarket,
  CardRefused,
  commitBidRootCalldata,
  openJson,
  PURPOSE,
  randomSalt,
  resolveRecipient,
  sealJson,
  toAddresses,
  balanceUqor,
  makeCard,
  veilAdsMarketAbi,
  type BidCore,
  type CampaignConfig,
  type Hex,
  type RecipientCard,
  type SealRecipient,
  type VeilAccount,
} from "@veilads/core";
import { HttpError, Router, chainOpts, env, envInt, getJsonUrl, log as mkLog, marketAddress, openDb, readJson, roleAccount, serviceUrls, type Db } from "@veilads/server";
import { MarketWatch, type CampaignState } from "@veilads/server/marketwatch";

const log = mkLog("bidder");
const BID_TTL_MS = 24 * 3600_000;

interface Viewer {
  evm: Hex;
  bech32: string;
  card: RecipientCard;
  recipient: SealRecipient;
  cardKey: string; // ML-KEM fingerprint: a change means the viewer rotated keys
}

interface ActiveCampaign {
  state: CampaignState;
  config: CampaignConfig;
  version: string; // sha256 of the sealed config
}

export async function startBidder(prefix = "", db: Db = openDb("bidder")) {
  const CHAIN = chainOpts();
  const urls = serviceUrls();
  const market = marketAddress();
  const AGENT_COUNT = envInt("AGENT_COUNT", 6);
  const SEEDED = envInt("SEEDED_AGENT_COUNT", 4);
  const agents: VeilAccount[] = Array.from({ length: AGENT_COUNT }, (_, i) => roleAccount("AGENTS", i));
  const byEvm = new Map(agents.map((a) => [a.evm.toLowerCase(), a]));
  // Service accounts publish cards too; they are not viewers.
  const services = new Set(
    [roleAccount("ORACLE"), roleAccount("RELAYER"), roleAccount("TREASURY"), ...Array.from({ length: 4 }, (_, i) => roleAccount("ADVERTISERS", i))].map((a) => a.evm.toLowerCase()),
  );
  const secret = crypto.createHash("sha256").update(`veil-bidder-slots|${env("AGENTS_MNEMONIC")}`).digest();
  const watch = new MarketWatch(market, CHAIN.evmRpc);

  db.exec(`
    CREATE TABLE IF NOT EXISTS provision (advertiser TEXT PRIMARY KEY, agent_index INTEGER, at INTEGER);
    CREATE TABLE IF NOT EXISTS bids (campaign INTEGER, viewer TEXT, round INTEGER, root TEXT, version TEXT, card_key TEXT, expires_at INTEGER, PRIMARY KEY (campaign, viewer));
    CREATE TABLE IF NOT EXISTS rounds (agent TEXT, round INTEGER, root TEXT, count INTEGER, txhash TEXT, at INTEGER, PRIMARY KEY (agent, round));
  `);

  const viewers = new Map<string, Viewer>();
  const campaigns = new Map<number, ActiveCampaign>();
  let cardsSince = 0;
  const stats = { rounds: 0, sealed: 0, refused: 0, lastRoundAt: 0 };

  // Publish every agent's recipient card so advertisers can seal configs to it.
  async function publishCards() {
    for (const a of agents) {
      try {
        await fetch(`${urls.relay}/v1/cards/${a.address}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ card: makeCard(a, 0, CHAIN.chainId) }),
        });
      } catch (e) {
        log("card publish failed", (e as Error).message);
      }
    }
  }

  async function loadConfig(c: CampaignState): Promise<void> {
    const agent = byEvm.get(c.agent.toLowerCase());
    if (!agent) return;
    if (c.paused) {
      campaigns.delete(c.id);
      return;
    }
    let env: { envelope: string; sha256: string };
    try {
      env = await getJsonUrl(`${urls.relay}/v1/envelopes/${agent.address}/config-${c.id}`);
    } catch {
      return; // the advertiser has not uploaded the sealed config yet
    }
    const prev = campaigns.get(c.id);
    if (prev && prev.version === env.sha256) {
      prev.state = c;
      return;
    }
    try {
      const { value } = openJson<CampaignConfig>(env.envelope, PURPOSE.campaignConfig, agent, { aad: `campaign:${c.id}`, chainId: CHAIN.chainId });
      if (value.campaignId !== c.id) throw new Error("config is for another campaign");
      campaigns.set(c.id, { state: c, config: value, version: env.sha256 });
      log(`campaign #${c.id} (${value.creative.brand}) active on agent ${agent.evm.slice(0, 10)}…`);
    } catch (e) {
      log(`campaign #${c.id}: cannot use sealed config: ${(e as Error).message}`);
    }
  }

  async function discoverViewers() {
    const { cards } = await getJsonUrl<{ cards: { card: RecipientCard & { address: string; mlkemKeySha3: string }; updatedAt: number }[] }>(
      `${urls.relay}/v1/cards?since=${cardsSince}`,
    );
    for (const { card, updatedAt } of cards) {
      cardsSince = Math.max(cardsSince, updatedAt);
      const { evm, bech32 } = toAddresses(card.address);
      if (byEvm.has(evm.toLowerCase()) || services.has(evm.toLowerCase())) continue; // agents and service accounts
      const prev = viewers.get(evm.toLowerCase());
      if (prev && prev.cardKey === card.mlkemKeySha3) continue;
      try {
        // Accounts the watchdog got slashed earn nothing: don't spend gas sealing to them.
        const info = await watch.pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "viewerInfo", args: [evm] });
        if (info.flagged) continue;
        // verifyRecipientCard against the KEM registry and the proven ML-DSA-87 key on chain.
        const recipient = await resolveRecipient(bech32, card, { ...CHAIN, requireProven: true });
        viewers.set(evm.toLowerCase(), { evm, bech32, card, recipient, cardKey: card.mlkemKeySha3 });
        log(`viewer ${evm.slice(0, 10)}… verified${prev ? " (key rotated: re-sealing)" : ""}`);
      } catch (e) {
        stats.refused++;
        if (!(e instanceof CardRefused)) log("card check failed", (e as Error).message);
      }
    }
  }

  const slotFor = (agent: VeilAccount, campaignId: number, viewer: Hex) =>
    "b" + crypto.createHmac("sha256", secret).update(`${agent.evm}|${campaignId}|${viewer.toLowerCase()}`).digest("hex").slice(0, 40);

  let busy = false;
  async function round() {
    if (busy) return;
    busy = true;
    try {
      const now = Date.now();
      const byAgent = new Map<string, { agent: VeilAccount; cores: BidCore[]; recipients: Viewer[]; campaignIds: number[] }>();
      for (const ac of campaigns.values()) {
        const c = ac.state;
        if (c.paused || c.escrow < BigInt(ac.config.maxPrice)) continue;
        const agent = byEvm.get(c.agent.toLowerCase());
        if (!agent) continue;
        for (const v of viewers.values()) {
          const row = db.prepare("SELECT version, card_key, expires_at FROM bids WHERE campaign = ? AND viewer = ?").get(c.id, v.evm.toLowerCase()) as
            | { version: string; card_key: string; expires_at: number }
            | undefined;
          if (row && row.version === ac.version && row.card_key === v.cardKey && row.expires_at - now > 3600_000) continue;
          const slot = byAgent.get(agent.evm) ?? { agent, cores: [], recipients: [], campaignIds: [] };
          byAgent.set(agent.evm, slot);
          slot.cores.push({
            v: 1,
            campaignId: c.id,
            agent: agent.evm,
            viewer: v.evm,
            maxPrice: ac.config.maxPrice,
            targeting: ac.config.targeting,
            creative: ac.config.creative,
            questions: ac.config.questions,
            freqCap: ac.config.freqCap,
            round: 0,
            issuedAt: now,
            expiresAt: now + BID_TTL_MS,
            salt: randomSalt(),
          });
          slot.recipients.push(v);
          slot.campaignIds.push(c.id);
        }
      }
      for (const { agent, cores, recipients } of byAgent.values()) {
        const last = db.prepare("SELECT MAX(round) r FROM rounds WHERE agent = ?").get(agent.evm) as { r: number | null };
        const roundNo = (last.r ?? 0) + 1;
        for (const core of cores) core.round = roundNo;
        const { root, plaintexts } = buildRound(cores);
        // Seal each bid to its viewer (card already verified against the chain) and upload.
        await Promise.all(
          plaintexts.map(async (pt, i) => {
            const v = recipients[i];
            const envelope = sealJson([v.recipient], PURPOSE.bid, pt, { aad: v.evm.toLowerCase(), chainId: CHAIN.chainId });
            const r = await fetch(`${urls.relay}/v1/envelopes/${v.evm}/${slotFor(agent, cores[i].campaignId, v.evm)}`, {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ purpose: PURPOSE.bid, envelope }),
            });
            if (!r.ok) throw new Error(`relay refused envelope: HTTP ${r.status}`);
          }),
        );
        // Commit the round's root on chain (hybrid-signed MsgCrossVMCall from the agent).
        const tx = await callMarket(agent, market, commitBidRootCalldata(root, cores.length), CHAIN);
        db.prepare("INSERT INTO rounds (agent, round, root, count, txhash, at) VALUES (?, ?, ?, ?, ?, ?)").run(agent.evm, roundNo, root, cores.length, tx.txhash, Date.now());
        const ins = db.prepare(
          "INSERT OR REPLACE INTO bids (campaign, viewer, round, root, version, card_key, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        );
        cores.forEach((core, i) => ins.run(core.campaignId, recipients[i].evm.toLowerCase(), roundNo, root, campaigns.get(core.campaignId)!.version, recipients[i].cardKey, core.expiresAt));
        stats.rounds++;
        stats.sealed += cores.length;
        stats.lastRoundAt = Date.now();
        log(`agent ${agent.evm.slice(0, 10)}… round ${roundNo}: sealed ${cores.length} bids, root ${root.slice(0, 12)}… committed ${tx.txhash.slice(0, 12)}…`);
      }
    } catch (e) {
      log("round failed:", (e as Error).message);
    } finally {
      busy = false;
    }
  }

  watch.onCampaign((c) => void loadConfig(c));
  await publishCards();
  watch.start(4000, (e) => log("watch error", (e as Error).message));
  // configs may arrive after the CampaignCreated event: retry those we lack
  setInterval(() => {
    for (const c of watch.campaigns.values()) if (!campaigns.has(c.id) && byEvm.has(c.agent.toLowerCase())) void loadConfig(c);
  }, 5000);
  const tick = async () => {
    try {
      await discoverViewers();
    } catch (e) {
      log("discovery error", (e as Error).message);
    }
    await round();
    setTimeout(tick, envInt("BIDDER_ROUND_MS", 3000));
  };
  void tick();

  // ---------------------------------------------------------------- API
  const r = new Router(prefix);
  r.get("/v1/health", () => ({ ok: true, service: "bidder" }));

  /** Campaign Studio: give an advertiser its own bidding agent. */
  r.post("/v1/agents/provision", async (c) => {
    const { advertiser } = await readJson<{ advertiser?: string }>(c);
    const adv = toAddresses(String(advertiser ?? "")).evm.toLowerCase();
    // Shared managed agent (default): one root commitment per round for every advertiser,
    // the cheapest option. BIDDER_SHARED_AGENT=0 gives each advertiser its own agent identity.
    if (env("BIDDER_SHARED_AGENT", "1") !== "0") return { agent: agents[0].evm, agentBech32: agents[0].address, index: 0, shared: true };
    let row = db.prepare("SELECT agent_index FROM provision WHERE advertiser = ?").get(adv) as { agent_index: number } | undefined;
    if (!row) {
      const used = (db.prepare("SELECT COUNT(*) n FROM provision").get() as { n: number }).n;
      const index = SEEDED + (used % Math.max(1, AGENT_COUNT - SEEDED));
      db.prepare("INSERT INTO provision (advertiser, agent_index, at) VALUES (?, ?, ?)").run(adv, index, Date.now());
      row = { agent_index: index };
    }
    const a = agents[row.agent_index];
    if (!a) throw new HttpError(503, "no agent available");
    return { agent: a.evm, agentBech32: a.address, index: row.agent_index };
  });

  r.get("/v1/status", async () => ({
    agents: await Promise.all(agents.map(async (a, i) => ({ index: i, address: a.evm, qor: Number(await balanceUqor(a.address, CHAIN)) / 1e6 }))),
    viewers: viewers.size,
    campaigns: [...campaigns.values()].map((c) => ({ id: c.state.id, brand: c.config.creative.brand, agent: c.state.agent })),
    ...stats,
  }));

  r.get("/v1/rounds", () => ({
    rounds: db.prepare("SELECT agent, round, root, count, txhash, at FROM rounds ORDER BY at DESC LIMIT 50").all(),
  }));

  return r;
}
