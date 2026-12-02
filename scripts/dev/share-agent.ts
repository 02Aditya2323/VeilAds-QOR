// Point seeded campaigns at the shared managed agent (AGENTS[0]) and move the
// sealed configs to it. setAgent carries no value, so it goes as a hybrid-signed
// MsgCrossVMCall (no EVM window).
import { encodeFunctionData } from "viem";
import { callMarket, makeCard, openJson, PURPOSE, resolveRecipient, sealJson, veilAdsMarketAbi, readCampaign, publicClient, type CampaignConfig } from "@veilads/core";
import { marketAddress, roleAccount, serviceUrls } from "@veilads/server";
import { CREATIVES } from "../../creatives/specs.ts";
import { CHAIN, printTx, readDeployment } from "../lib/ops.ts";
const urls = serviceUrls();
const market = marketAddress();
const shared = roleAccount("AGENTS", 0);
const sharedR = await resolveRecipient(shared.address, makeCard(shared, 0, CHAIN.chainId), CHAIN);
const ids = (readDeployment() as { campaigns: Record<string, number> }).campaigns;
const pub = publicClient(CHAIN.evmRpc);
for (const spec of CREATIVES) {
  const id = ids[spec.id];
  const c = await pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "campaign", args: [BigInt(id)] });
  if (c.agent.toLowerCase() === shared.evm.toLowerCase()) continue;
  const old = roleAccount("AGENTS", spec.advertiser);
  const env = (await (await fetch(`${urls.relay}/v1/envelopes/${old.address}/config-${id}`)).json()) as { envelope: string };
  const cfg = openJson<CampaignConfig>(env.envelope, PURPOSE.campaignConfig, old, { aad: `campaign:${id}` }).value;
  await fetch(`${urls.relay}/v1/envelopes/${shared.address}/config-${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose: PURPOSE.campaignConfig, envelope: sealJson([sharedR], PURPOSE.campaignConfig, cfg, { aad: `campaign:${id}` }) }) });
  const adv = roleAccount("ADVERTISERS", spec.advertiser);
  const tx = await callMarket(adv, market, encodeFunctionData({ abi: veilAdsMarketAbi, functionName: "setAgent", args: [BigInt(id), shared.evm] }), CHAIN);
  printTx(`${spec.brand}: setAgent -> shared managed agent`, tx);
}
void readCampaign;
