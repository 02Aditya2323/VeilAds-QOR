// npx tsx scripts/dev/register.ts <ROLE> <index>  — register an account's ML-DSA-87 key (first tx)
import { ensureRegistered } from "@veilads/core";
import { roleAccount, type Role } from "@veilads/server";
import { CHAIN } from "../lib/ops.ts";
const [role, idx] = process.argv.slice(2);
const a = roleAccount(role as Role, Number(idx));
console.log(await ensureRegistered(a, CHAIN));
