import { test } from "node:test";
import assert from "node:assert/strict";
import { clearingPrice, relevance, runAuction, splitView, REL_SCALE } from "../src/auction.ts";
import { vectorFrom, zeroVector } from "../src/taxonomy.ts";
import { mqor } from "../src/units.ts";

const profile = vectorFrom({ fitness: 0.9, outdoors: 0.7, coffee: 0.4 });

test("relevance is cosine similarity in [0, 1]", () => {
  assert.equal(relevance(profile, profile).toFixed(6), "1.000000");
  assert.equal(relevance(profile, vectorFrom({ gaming: 1 })), 0);
  assert.equal(relevance(zeroVector(), profile), 0);
  const r = relevance(profile, vectorFrom({ fitness: 1 }));
  assert.ok(r > 0.5 && r < 1);
});

test("GSP: the winner pays what it needed to beat the runner-up, never more than its max", () => {
  const bids = [
    { campaignId: 1, maxPrice: mqor(4), targeting: vectorFrom({ fitness: 1, outdoors: 0.8 }) },
    { campaignId: 2, maxPrice: mqor(6), targeting: vectorFrom({ gaming: 1, coffee: 0.2 }) },
    { campaignId: 3, maxPrice: mqor(3), targeting: vectorFrom({ outdoors: 1 }) },
  ];
  const res = runAuction(bids, profile, { reserve: mqor(0.5) })!;
  assert.equal(res.winner.bid.campaignId, 1);
  assert.ok(res.runnerUp);
  // winner score must still be >= runner-up score at the clearing price
  assert.ok(res.price * res.winner.rel >= res.runnerUp!.score);
  assert.ok(res.price <= mqor(4));
  assert.ok(res.price >= mqor(0.5));
});

test("GSP: alone in the auction, the winner pays the reserve", () => {
  const res = runAuction([{ campaignId: 9, maxPrice: mqor(5), targeting: profile }], profile, { reserve: mqor(0.5) })!;
  assert.equal(res.price, mqor(0.5));
  assert.equal(res.runnerUp, undefined);
});

test("GSP: price capped at the winner's own committed max", () => {
  const p = clearingPrice({ bid: { maxPrice: mqor(1) }, rel: REL_SCALE / 10n }, { score: mqor(5) * REL_SCALE }, mqor(0.1));
  assert.equal(p, mqor(1));
});

test("bids below the reserve or off-topic never win", () => {
  const res = runAuction(
    [
      { campaignId: 1, maxPrice: mqor(0.1), targeting: profile },
      { campaignId: 2, maxPrice: mqor(9), targeting: vectorFrom({ gaming: 1 }) },
    ],
    profile,
    { reserve: mqor(0.5) },
  );
  assert.equal(res, undefined);
});

test("earnings split conserves value for every multiplier", () => {
  for (let m = 3000n; m <= 16000n; m += 250n) {
    for (const c of [1n, 999n, mqor(0.5), mqor(3), mqor(20)]) {
      const { debit, credit } = splitView(c, m);
      assert.ok(credit <= debit, `credit <= debit at m=${m}`);
      assert.ok(debit <= c, "advertiser never pays above the clearing price");
      if (debit > 1000n) assert.ok((debit - credit) * 10_000n <= debit * 3_500n, "protocol share <= 35%");
    }
  }
});
