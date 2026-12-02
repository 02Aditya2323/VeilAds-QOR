// npm run anchor -- on|off|test
// Stretch: after each settled batch, VeilAdsMarket writes "veilads epoch N root 0x…"
// into the governance-approved qday-receipts Native contract through the CrossVM
// bridge (0x…0901), atomically with the batch.
import { encodeFunctionData, keccak256, stringToBytes } from "viem";
import { batchMessage, callMarket, mldsaSign, publicClient, QDAY_RECEIPTS, veilAdsMarketAbi, type Batch } from "@veilads/core";
import { marketAddress, roleAccount, serviceUrls } from "@veilads/server";
import { CHAIN, printTx } from "./lib/ops.ts";
const market = marketAddress();
const pub = publicClient(CHAIN.evmRpc);
const cmd = process.argv[2] ?? "test";
if (cmd === "on" || cmd === "off") {
  const tx = await callMarket(roleAccount("TREASURY"), market, encodeFunctionData({ abi: veilAdsMarketAbi, functionName: "setAnchor", args: [cmd === "on", QDAY_RECEIPTS] }), CHAIN);
  printTx(`owner: setAnchor(${cmd})`, tx);
} else {
  const epoch = (await pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "lastEpoch" })) + 1n;
  const b: Batch = { epoch, receiptsRoot: keccak256(stringToBytes(`anchor-test-${epoch}`)), debits: [], credits: [], slashes: [], refunds: [], protocolFee: 0n };
  const signature = mldsaSign(roleAccount("ORACLE"), batchMessage(9800, market, b));
  const r = await fetch(`${serviceUrls().relayer}/v1/batch`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ batch: b, signature }, (_k, v) => (typeof v === "bigint" ? v.toString() : v)) });
  console.log(r.status, await r.text());
  const q = await fetch(`${CHAIN.rest}/cosmwasm/wasm/v1/contract/${QDAY_RECEIPTS}/smart/${btoa('{"latest":{"limit":2}}')}`);
  console.log(JSON.stringify(await q.json()).slice(0, 600));
}
