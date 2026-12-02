// npm run deploy
//
// Deploys VeilAdsMarket to qorechain-diana from the treasury account:
//   1. open an EVM authorisation window (hybrid-signed native message; a deploy
//      needs an unscoped window), 2 txs, 600 blocks
//   2. deploy the contract (EVM lane)
//   3. close the window again
// Writes VEIL_MARKET_ADDRESS to .env and deployments/diana.json.
import { createWalletClient, http, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  diana,
  maxFeeUqor,
  msgCloseEvmWindow,
  msgOpenEvmWindow,
  publicClient,
  sendTx,
  sleep,
  veilAdsMarketAbi,
  veilAdsMarketBytecode,
} from "@veilads/core";
import { roleAccount } from "@veilads/server";
import { updateEnv } from "./lib/env.ts";
import { CHAIN, c, printTx, writeDeployment } from "./lib/ops.ts";

/** Demo parameters: production would use days, not seconds. */
export const DEMO_PARAMS = {
  holdingPeriod: 45n, // seconds a credit stays pending (and challengeable)
  bondReleaseDelay: 900n, // the bond is refunded after 15 minutes in good standing
  bondTarget: 2n * 10n ** 15n, // 2 mQOR
  bondShareBps: 5000, // half of each early credit fills the bond
  viewerDailyCap: 300n * 10n ** 15n, // 300 mQOR per viewer per day
  maxPricePerView: 20n * 10n ** 15n, // hard cap: 20 mQOR per verified view
  maxFeeBps: 3500, // the protocol never keeps more than 35% of a batch
  challengeBond: 5n * 10n ** 16n, // 0.05 QOR to challenge a batch
};

async function main() {
  const treasury = roleAccount("TREASURY");
  const oracle = roleAccount("ORACLE");
  console.log(c.b("\nDeploy VeilAdsMarket to qorechain-diana"));
  console.log(`  deployer/owner/treasury ${treasury.evm}`);
  console.log(`  oracle                  ${oracle.evm}`);

  const pub = publicClient(CHAIN.evmRpc);
  const gasPrice = await pub.getGasPrice();
  const maxFeePerGas = gasPrice * 2n;
  const gas = 6_000_000n;
  const valueCap = maxFeeUqor(gas, maxFeePerGas) * 2n;
  const win = await sendTx(treasury, [msgOpenEvmWindow(treasury.address, { blocks: 600, maxTxs: 2, maxValueUqor: valueCap })], CHAIN);
  printTx("treasury: open EVM window (600 blocks, 2 txs)", win);
  await sleep(2500);

  const wallet = createWalletClient({
    account: privateKeyToAccount(toHex(treasury.classical.privateKey)),
    chain: diana,
    transport: http(CHAIN.evmRpc),
  });
  const hash = await wallet.deployContract({
    abi: veilAdsMarketAbi,
    bytecode: veilAdsMarketBytecode as Hex,
    args: [oracle.evm, treasury.evm, DEMO_PARAMS],
    gas,
    maxFeePerGas,
    maxPriorityFeePerGas: gasPrice / 10n,
  });
  const rcpt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (rcpt.status !== "success" || !rcpt.contractAddress) throw new Error(`deploy reverted: ${hash}`);
  printTx(`deploy VeilAdsMarket ${rcpt.contractAddress}`, hash, "evm");

  const close = await sendTx(treasury, [msgCloseEvmWindow(treasury.address)], CHAIN);
  printTx("treasury: close EVM window", close);

  updateEnv({ VEIL_MARKET_ADDRESS: rcpt.contractAddress });
  writeDeployment({
    VeilAdsMarket: rcpt.contractAddress,
    deployTx: hash,
    deployBlock: Number(rcpt.blockNumber),
    params: DEMO_PARAMS,
    owner: treasury.evm,
    oracle: oracle.evm,
  });
  console.log(c.g(`\nVeilAdsMarket deployed at ${rcpt.contractAddress} (gas ${rcpt.gasUsed})`));
}

main().catch((e) => {
  console.error(c.r(`\ndeploy failed: ${(e as Error).message}`));
  process.exit(1);
});
