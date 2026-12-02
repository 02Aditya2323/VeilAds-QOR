// The TypeScript encoders of the signed messages must match the contract byte
// for byte. Deploys VeilAdsMarket on a local anvil and compares. Skipped when
// anvil is not installed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { createPublicClient, createWalletClient, http, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { veilAdsMarketAbi, veilAdsMarketBytecode } from "../src/abi/VeilAdsMarket.ts";
import { batchMessage, claimMessage, type Batch } from "../src/market.ts";

const ANVIL = [path.join(os.homedir(), ".foundry/bin/anvil"), "anvil"].find((p) => spawnSync(p, ["--version"]).status === 0);
const PORT = 18545 + Math.floor(Math.random() * 1000);
const KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as const;

test("batchMessage and claimMessage match the contract", { skip: !ANVIL }, async () => {
  const proc = spawn(ANVIL!, ["--port", String(PORT), "--chain-id", "9800", "--silent"], { stdio: "ignore" });
  after(() => proc.kill());
  const rpc = `http://127.0.0.1:${PORT}`;
  const pub = createPublicClient({ transport: http(rpc) });
  for (let i = 0; i < 50; i++) {
    try {
      await pub.getChainId();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const account = privateKeyToAccount(KEY);
  const wallet = createWalletClient({ account, transport: http(rpc), chain: { id: 9800, name: "anvil", nativeCurrency: { name: "Q", symbol: "Q", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } } });
  const params = { holdingPeriod: 60n, bondReleaseDelay: 600n, bondTarget: 3n * 10n ** 15n, bondShareBps: 5000, viewerDailyCap: 10n ** 17n, maxPricePerView: 10n ** 16n, maxFeeBps: 3500, challengeBond: 10n ** 16n };
  const hash = await wallet.deployContract({ abi: veilAdsMarketAbi, bytecode: veilAdsMarketBytecode, args: [account.address, account.address, params] });
  const rcpt = await pub.waitForTransactionReceipt({ hash });
  const market = rcpt.contractAddress as Hex;

  const b: Batch = {
    epoch: 7n,
    receiptsRoot: "0x1111111111111111111111111111111111111111111111111111111111111111",
    debits: [{ campaignId: 3n, amount: 12345n, views: 4 }],
    credits: [
      { viewer: "0x2222222222222222222222222222222222222222", amount: 777n },
      { viewer: "0x3333333333333333333333333333333333333333", amount: 888n },
    ],
    slashes: ["0x4444444444444444444444444444444444444444"],
    refunds: [{ campaignId: 3n, amount: 5n }],
    protocolFee: 99n,
  };
  const onChain = await pub.readContract({
    address: market,
    abi: veilAdsMarketAbi,
    functionName: "batchMessage",
    args: [b.epoch, b.receiptsRoot, b.debits, b.credits, b.slashes, b.refunds, b.protocolFee],
  });
  assert.equal(onChain, toHex(batchMessage(9800, market, b)));

  const viewer = "0x5555555555555555555555555555555555555555" as Hex;
  const claimOnChain = await pub.readContract({ address: market, abi: veilAdsMarketAbi, functionName: "claimMessage", args: [viewer, 4242n, 3n] });
  assert.equal(claimOnChain, toHex(claimMessage(9800, market, viewer, 4242n, 3n)));
});
