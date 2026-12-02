// Offline smoke test of the relay (no chain needed).
// Start it first: npm run start -w @veilads/relay
import { accountFromMnemonic, newMnemonic, makeCard, sealJson, PURPOSE } from "@veilads/core";
import { recipientOf } from "@qorechain/qoreseal";
const a = accountFromMnemonic(newMnemonic());
const card = makeCard(a);
let r = await fetch(`http://localhost:8787/v1/cards/${a.address}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ card }) });
console.log("card put", r.status, await r.text());
const env = sealJson([recipientOf(a.sealKeys(0))], PURPOSE.bid, { hello: 1 });
r = await fetch(`http://localhost:8787/v1/envelopes/${a.evm}/bslot1`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose: PURPOSE.bid, envelope: env }) });
console.log("envelope put", r.status, await r.text());
r = await fetch(`http://localhost:8787/v1/envelopes/${a.address}/bslot1`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ purpose: PURPOSE.bid, envelope: "qoreseal:garbage" }) });
console.log("garbage refused", r.status, await r.text());
console.log("inspect", await (await fetch(`http://localhost:8787/v1/inspect/${a.evm}`)).text());
console.log("cards feed", (await (await fetch(`http://localhost:8787/v1/cards?since=0`)).json()).cards.length);
console.log("stats", await (await fetch(`http://localhost:8787/v1/stats`)).text());
