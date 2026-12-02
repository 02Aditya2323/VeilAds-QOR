// npm run init-env
//
// Creates .env with one fresh secret phrase per service role. Existing values
// are never overwritten, so it is safe to run again. Prints addresses only.
//
//   TREASURY    receives faucet QOR, deploys the contracts, funds the others
//   ORACLE      Attention Oracle: ML-DSA-87 batch signer + ML-KEM recipient
//   RELAYER     gas sponsor: fee grants, claims and batches via cross-VM calls
//   ADVERTISERS seeded demo advertisers (HD index 0..n)
//   AGENTS      one bidder agent per advertiser (HD index 0..n)
//   BOTFARM     the "bot farm" operator (index 0) and its bots (1..n)
import fs from "node:fs";
import { accountFromMnemonic, newMnemonic } from "@veilads/core/accounts";
import { ENV_FILE, readEnv, updateEnv } from "./lib/env.ts";

const ROLES = ["TREASURY", "ORACLE", "RELAYER", "ADVERTISERS", "AGENTS", "BOTFARM"] as const;

if (!fs.existsSync(ENV_FILE)) {
  fs.writeFileSync(
    ENV_FILE,
    [
      "# VeilAds v2 local settings. Contains secrets: never commit (it is in .gitignore).",
      "# Testnet-only keys. Never reuse them on mainnet.",
      "",
      "QORE_CHAIN_ID=qorechain-diana",
      "QORE_REST=https://api-testnet.qore.host",
      "QORE_RPC=https://rpc-testnet.qore.host",
      "QORE_EVM_RPC=https://evm-testnet.qore.host",
      "",
    ].join("\n"),
    { mode: 0o600 },
  );
}

const env = readEnv();
const created: string[] = [];
for (const role of ROLES) {
  const key = `${role}_MNEMONIC`;
  if (!env[key]) {
    updateEnv({ [key]: newMnemonic() });
    created.push(role);
  }
}

const now = readEnv();
console.log(created.length ? `created keys for: ${created.join(", ")}` : "all role keys already present");
for (const role of ROLES) {
  const a = accountFromMnemonic(now[`${role}_MNEMONIC`], 0);
  console.log(`${role.padEnd(12)} ${a.address}  ${a.evm}`);
}
console.log(`\nsecrets are in ${ENV_FILE} (mode 600, gitignored)`);
