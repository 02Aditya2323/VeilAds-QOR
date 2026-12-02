// npm run seed  (the relay must be running)
// Creates the demo campaigns from creatives/specs.ts, exactly like Campaign
// Studio does: escrow through a scoped EVM window, answer key sealed to the
// Oracle, targeting/price sealed to the advertiser's own bidder agent.
// Each advertiser's missing campaigns go through ONE window (one window tx).
import { encodeFunctionData, parseEventLogs, type Hex } from "viem";
import {
  answerKeyHash,
  canonicalAnswerKey,
  canonicalMeta,
  makeCard,
  metaHash,
  PURPOSE,
  qor,
  randomSalt,
  resolveRecipient,
  sealJson,
  sendThroughWindow,
  vectorFrom,
  veilAdsMarketAbi,
  type AnswerKey,
  type CampaignConfig,
  type CampaignMeta,
} from "@veilads/core";
import { marketAddress, roleAccount, serviceUrls } from "@veilads/server";
import { CREATIVES } from "../creatives/specs.ts";
import { CHAIN, c, printTx, readDeployment, writeDeployment } from "./lib/ops.ts";

const urls = serviceUrls();
const market = marketAddress();
const oracle = roleAccount("ORACLE");
const put = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status} ${await r.text()}`);
};

async function main() {
  console.log(c.b("\nSeed demo campaigns\n"));
  // Publish cards (idempotent): the services do this too.
  await put(`${urls.relay}/v1/cards/${oracle.address}`, { card: makeCard(oracle, 0, CHAIN.chainId) });
  const dep = readDeployment() as { campaigns?: Record<string, number> };
  const campaigns = dep.campaigns ?? {};
  const oracleR = await resolveRecipient(oracle.address, makeCard(oracle, 0, CHAIN.chainId), CHAIN);

  const pending = CREATIVES.filter((spec) => {
    if (campaigns[spec.id]) console.log(c.d(`  ${spec.brand}: already campaign #${campaigns[spec.id]}`));
    return !campaigns[spec.id];
  }).map((spec) => {
    // Shared managed agent: one root commit per round for all campaigns (cheapest).
    const agent = roleAccount("AGENTS", process.env.BIDDER_SHARED_AGENT === "0" ? spec.advertiser : 0);
    const ref = randomSalt().slice(0, 34) as Hex;
    const meta: CampaignMeta = { v: 1, ref, brand: spec.brand, title: spec.title, description: spec.description, video: `/creatives/${spec.id}.mp4`, poster: `/creatives/${spec.id}.jpg`, color: spec.color, cta: spec.cta };
    const key: AnswerKey = { v: 1, ref, answers: spec.questions.map((q, i) => ({ questionId: i, correct: q.correct })), salt: randomSalt() };
    const metaJson = canonicalMeta(meta);
    const keyJson = canonicalAnswerKey(key);
    const data = encodeFunctionData({
      abi: veilAdsMarketAbi,
      functionName: "createCampaign",
      args: [agent.evm, qor(spec.dailyQor), answerKeyHash(keyJson), metaHash(metaJson)],
    });
    return { spec, agent, ref, meta, keyJson, data };
  });

  for (const adv of [...new Set(pending.map((p) => p.spec.advertiser))]) {
    const group = pending.filter((p) => p.spec.advertiser === adv);
    const advertiser = roleAccount("ADVERTISERS", adv);
    const { windowTx, receipts } = await sendThroughWindow(
      advertiser,
      group.map((p) => ({ to: market, data: p.data, value: qor(p.spec.escrowQor), gas: 400_000n })),
      { ...CHAIN, evmRpc: CHAIN.evmRpc },
    );
    if (windowTx) printTx(`advertiser ${adv}: open EVM window scoped to the market (${group.length} calls)`, windowTx);
    for (const [i, { spec, agent, ref, meta, keyJson }] of group.entries()) {
      const rc = receipts[i];
      if (rc.status !== "success") throw new Error(`${spec.brand}: createCampaign reverted ${rc.transactionHash}`);
      const id = Number(parseEventLogs({ abi: veilAdsMarketAbi, logs: rc.logs, eventName: "CampaignCreated" })[0].args.id);
      printTx(`${spec.brand}: createCampaign #${id} (${spec.escrowQor} QOR escrow)`, rc.transactionHash, "evm");

      const agentCard = makeCard(agent, 0, CHAIN.chainId);
      await put(`${urls.relay}/v1/cards/${agent.address}`, { card: agentCard });
      const agentR = await resolveRecipient(agent.address, agentCard, CHAIN);
      const config: CampaignConfig = {
        v: 1,
        campaignId: id,
        ref,
        targeting: vectorFrom(spec.targeting),
        maxPrice: (BigInt(Math.round(spec.maxPriceMqor * 1000)) * 10n ** 12n).toString(),
        freqCap: spec.freqCap,
        creative: { id: spec.id, brand: spec.brand, title: spec.title, video: meta.video, poster: meta.poster, cta: spec.cta, url: "", color: spec.color },
        questions: spec.questions.map((q, i) => ({ id: i, q: q.q, options: q.options })),
      };
      await put(`${urls.relay}/v1/public/campaign/${id}`, meta);
      await put(`${urls.relay}/v1/envelopes/${oracle.address}/answerkey-${id}`, { purpose: PURPOSE.answerKey, envelope: sealJson([oracleR], PURPOSE.answerKey, JSON.parse(keyJson), { aad: `campaign:${id}` }) });
      await put(`${urls.relay}/v1/envelopes/${agent.address}/config-${id}`, { purpose: PURPOSE.campaignConfig, envelope: sealJson([agentR], PURPOSE.campaignConfig, config, { aad: `campaign:${id}` }) });
      campaigns[spec.id] = id;
      writeDeployment({ campaigns });
    }
  }
  console.log(c.g("\nseeded:"), campaigns);
}

main().catch((e) => {
  console.error(c.r(`seed failed: ${(e as Error).message}`));
  process.exit(1);
});
