// npx tsx scripts/dev/topup.ts <ROLE> <index> <uqor> [FROM_ROLE]  — top up an account (default sender: treasury)
import { msgSend, sendTx } from "@veilads/core";
import { roleAccount, type Role } from "@veilads/server";
import { CHAIN } from "../lib/ops.ts";
const [role, idx, amount, from = "TREASURY"] = process.argv.slice(2);
const t = roleAccount(from as Role);
const to = roleAccount(role as Role, Number(idx));
const tx = await sendTx(t, [msgSend(t.address, to.address, BigInt(amount))], CHAIN);
console.log(`sent ${amount} uqor from ${from} to ${role}[${idx}] ${to.address}: ${tx.txhash}`);
