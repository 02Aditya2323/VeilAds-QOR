// npm run setup:chain
//
// After the TREASURY address got faucet QOR:
//   1. the treasury registers its ML-DSA-87 key (its first tx, classical-only)
//   2. one MsgMultiSend from the treasury funds every service account
//   3. every service account registers its ML-DSA-87 key, and its ML-KEM-1024
//      key where it receives sealed data (Oracle, bidder agents)
// Safe to run again: it only does what is missing.
import { balanceUqor, ensureRegistered, msgMultiSend, sendTx, type VeilAccount } from "@veilads/core";
import { roleAccount } from "@veilads/server";
import { CHAIN, c, printTx, qorBalance, writeDeployment } from "./lib/ops.ts";

const Q = 1_000_000n; // uqor per QOR
export const ADVERTISER_COUNT = 4;
export const AGENT_COUNT = 6;

const treasury = roleAccount("TREASURY");
const oracle = roleAccount("ORACLE");
const relayer = roleAccount("RELAYER");
const advertisers = Array.from({ length: ADVERTISER_COUNT }, (_, i) => roleAccount("ADVERTISERS", i));
const agents = Array.from({ length: AGENT_COUNT }, (_, i) => roleAccount("AGENTS", i));
const botfarm = roleAccount("BOTFARM", 0);

/** Target balance (uqor) per account. */
const targets: [string, VeilAccount, bigint, boolean][] = [
  ["oracle", oracle, Q / 4n, true],
  ["relayer", relayer, 8n * Q, false],
  ...advertisers.map((a, i): [string, VeilAccount, bigint, boolean] => [`advertiser ${i}`, a, i < 2 ? 1_300_000n : 700_000n, false]),
  ...agents.map((a, i): [string, VeilAccount, bigint, boolean] => [`agent ${i}`, a, 350_000n, true]),
  ["bot-farm operator", botfarm, 1_700_000n, false],
];

async function main() {
  console.log(c.b("\nVeilAds chain setup on qorechain-diana\n"));
  const tb = await balanceUqor(treasury.address, CHAIN);
  console.log(`treasury ${treasury.address}  ${await qorBalance(treasury)} QOR`);
  if (tb === 0n) {
    console.log(c.r("\nThe treasury has no QOR yet. Claim faucet QOR for it at https://dashboard.qorechain.io/faucet"));
    process.exit(1);
  }

  console.log(c.b("\n1. treasury keys"));
  const tr = await ensureRegistered(treasury, { ...CHAIN, withKem: false });
  if (tr.pqTx) printTx("treasury: register ML-DSA-87 key", tr.pqTx);
  if (tr.kemTx) printTx("treasury: register ML-KEM-1024 key", tr.kemTx);

  console.log(c.b("\n2. fund service accounts (one MsgMultiSend)"));
  const outputs: { to: string; uqor: bigint }[] = [];
  for (const [, a, want] of targets) {
    const have = await balanceUqor(a.address, CHAIN);
    if (have < want / 2n) outputs.push({ to: a.address, uqor: want - have });
  }
  if (outputs.length) {
    const total = outputs.reduce((s, x) => s + x.uqor, 0n);
    console.log(`  sending ${Number(total) / 1e6} QOR to ${outputs.length} accounts`);
    const tx = await sendTx(treasury, [msgMultiSend(treasury.address, outputs)], CHAIN);
    printTx("treasury: fund service accounts (MsgMultiSend)", tx);
  } else console.log(c.d("  all funded"));

  console.log(c.b("\n3. register post-quantum keys"));
  for (const [name, a, , kem] of targets) {
    {
      const r = await ensureRegistered(a, { ...CHAIN, withKem: kem });
      if (r.pqTx) printTx(`${name}: register ML-DSA-87 key`, r.pqTx);
      if (r.kemTx) printTx(`${name}: register ML-KEM-1024 key`, r.kemTx);
      if (!r.pqTx && !r.kemTx) console.log(c.d(`  ${name}: already registered`));
    }
  }

  writeDeployment({
    network: "qorechain-diana",
    evmChainId: 9800,
    accounts: {
      treasury: treasury.evm,
      oracle: oracle.evm,
      relayer: relayer.evm,
      advertisers: advertisers.map((a) => a.evm),
      agents: agents.map((a) => a.evm),
      botfarmOperator: botfarm.evm,
    },
  });
  console.log(c.b("\nbalances"));
  for (const [name, a] of [["treasury", treasury] as const, ...targets.map(([n, a]) => [n, a] as const)]) {
    console.log(`  ${name.padEnd(18)} ${a.address}  ${await qorBalance(a)} QOR`);
  }
}

main().catch((e) => {
  console.error(c.r(`\nsetup failed: ${(e as Error).message}`));
  process.exit(1);
});
