import { keccak256, stringToBytes } from "viem";
import { callMarket, commitBidRootCalldata, setSourceVm } from "@veilads/core";
import { marketAddress, roleAccount } from "@veilads/server";
import { CHAIN } from "../lib/ops.ts";
for (const v of process.argv.slice(2)) {
  setSourceVm(v);
  try {
    const tx = await callMarket(roleAccount("RELAYER"), marketAddress(), commitBidRootCalldata(keccak256(stringToBytes("srcvm" + v + Date.now())), 1), CHAIN);
    console.log(v, "OK", tx.txhash, "gas", tx.gasUsed);
    break;
  } catch (e) { console.log(v, "FAIL", (e as Error).message.slice(0, 200)); }
}
