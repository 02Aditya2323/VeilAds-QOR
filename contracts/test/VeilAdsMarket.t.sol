// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {VeilAdsMarket} from "../src/VeilAdsMarket.sol";
import {QorePrecompiles} from "../src/QorePrecompiles.sol";
import {Base} from "./Base.t.sol";

contract VeilAdsMarketTest is Base {
    // ------------------------------------------------------------ campaigns

    function test_createCampaign_storesOnlyFingerprints() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        VeilAdsMarket.Campaign memory c = market.campaign(id);
        assertEq(c.advertiser, advertiser);
        assertEq(c.agent, agent);
        assertEq(c.escrow, 1 ether);
        assertEq(c.dailyBudget, 0.5 ether);
        assertEq(c.answerKeyHash, keccak256("answers"));
        assertEq(c.metaHash, keccak256("meta"));
        assertEq(address(market).balance, 1 ether);
    }

    function test_createCampaign_needsEscrow() public {
        vm.prank(advertiser);
        vm.expectRevert(VeilAdsMarket.ZeroAmount.selector);
        market.createCampaign(agent, 1, bytes32(0), bytes32(0));
    }

    function test_topUp_pause_withdrawAfterGrace() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        vm.prank(advertiser);
        market.topUp{value: 0.5 ether}(id);
        assertEq(market.campaign(id).escrow, 1.5 ether);

        vm.prank(advertiser);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.CampaignLive.selector, id));
        market.withdrawRemaining(id);

        vm.prank(advertiser);
        market.setPaused(id, true);
        vm.prank(advertiser);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.SettlementGrace.selector, id, vm.getBlockTimestamp() + 60));
        market.withdrawRemaining(id);

        skip(60);
        uint256 before = advertiser.balance;
        vm.prank(advertiser);
        market.withdrawRemaining(id);
        assertEq(advertiser.balance - before, 1.5 ether);
        assertEq(market.campaign(id).escrow, 0);
    }

    function test_onlyAdvertiserControlsCampaign() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        vm.prank(alice);
        vm.expectRevert(VeilAdsMarket.NotAdvertiser.selector);
        market.setPaused(id, true);
        vm.prank(alice);
        vm.expectRevert(VeilAdsMarket.NotAdvertiser.selector);
        market.setAgent(id, alice);
    }

    function test_bidRoots_keyedByCommitter_noFrontRunning() public {
        bytes32 root = keccak256("round-1");
        vm.prank(alice); // an attacker copies the agent's root from the mempool
        market.commitBidRoot(root, 3);
        vm.prank(agent); // the agent's own commitment still lands
        market.commitBidRoot(root, 3);
        (address committer, uint64 at, uint32 count) = market.bidRoots(agent, root);
        assertEq(committer, agent);
        assertEq(at, vm.getBlockTimestamp());
        assertEq(count, 3);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.RootExists.selector, root));
        market.commitBidRoot(root, 3);
    }

    // ------------------------------------------------------- happy path

    function test_settleThenClaim_endToEnd() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credits2(alice, 6 * MQOR, bob, 1 * MQOR);
        b.fee = uint128(3 * MQOR);
        settle(1, b);

        assertEq(market.lastEpoch(), 1);
        assertEq(market.campaign(id).escrow, 1 ether - 10 * MQOR);
        assertEq(market.campaign(id).verifiedViews, 5);
        // Pending during the holding period: nothing claimable yet.
        assertEq(pendingOf(alice), 6 * MQOR);
        assertEq(claimable(alice), 0);

        skip(60);
        // Half of the first earnings fill the bond (target 3 mQOR), the rest unlocks.
        assertEq(claimable(alice), 3 * MQOR);
        assertEq(bondOf(alice), 3 * MQOR);
        assertEq(claimable(bob), MQOR / 2);

        bytes memory sig = claimSig(alice, 3 * MQOR);
        vm.prank(relayer); // the relayer pays the gas, the money goes to alice
        market.claim(alice, uint128(3 * MQOR), sig);
        assertEq(alice.balance, 3 * MQOR);
        assertEq(relayer.balance, 0);
        assertEq(claimable(alice), 0);
    }

    function test_unlinkedLists_multipleCampaigns() public {
        uint256 a = newCampaign(1 ether, 0.5 ether);
        uint256 c = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = new VeilAdsMarket.Debit[](2);
        b.debits[0] = VeilAdsMarket.Debit(a, uint128(4 * MQOR), 2);
        b.debits[1] = VeilAdsMarket.Debit(c, uint128(6 * MQOR), 3);
        b.credits = credits2(alice, 4 * MQOR, bob, 3 * MQOR);
        b.fee = uint128(3 * MQOR);
        settle(1, b);
        VeilAdsMarket.BatchInfo memory info = market.batchInfo(1);
        assertEq(info.totalDebits, 10 * MQOR);
        assertEq(info.totalCredits, 7 * MQOR);
        assertEq(info.views, 5);
        assertEq(info.debitsHash, keccak256(abi.encode(b.debits)));
    }

    // ---------------------------------------------------- oracle checks

    function test_batch_rejectsBadOracleSignature() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 7 * MQOR);
        bytes memory forged = sign(hex"bad0", market.batchMessage(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0));
        vm.expectRevert(VeilAdsMarket.BadOracleSignature.selector);
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, forged);
    }

    function test_batch_signatureBoundToContent() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 7 * MQOR);
        bytes memory sig = oracleSig(1, b);
        b.credits[0].viewer = bob; // re-route the credit
        vm.expectRevert(VeilAdsMarket.BadOracleSignature.selector);
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    function test_batch_rejectsUnprovenOracleKey() public {
        keys.setKey(oracle, true, false, ORACLE_KEY);
        B memory b = emptyBatch();
        bytes memory sig = oracleSig(1, b);
        vm.expectRevert(abi.encodeWithSelector(QorePrecompiles.PqcKeyNotProven.selector, oracle));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    function test_batch_rejectsUnregisteredOracleKey() public {
        keys.setKey(oracle, false, false, "");
        B memory b = emptyBatch();
        bytes memory sig = oracleSig(1, b);
        vm.expectRevert(abi.encodeWithSelector(QorePrecompiles.PqcKeyNotRegistered.selector, oracle));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    function test_batch_rejectsWrongAlgorithm() public {
        keys.setAlgorithm(oracle, 7);
        B memory b = emptyBatch();
        bytes memory sig = oracleSig(1, b);
        vm.expectRevert(abi.encodeWithSelector(QorePrecompiles.PqcKeyWrongAlgorithm.selector, oracle, 7));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    function test_batch_replayedOrSkippedEpoch() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 7 * MQOR);
        bytes memory sig = oracleSig(1, b);
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
        // The same signed batch again: the epoch is the nonce.
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.BadEpoch.selector, 2, 1));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
        // Re-signing it for epoch 3 skips 2.
        bytes memory sig3 = oracleSig(3, b);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.BadEpoch.selector, 2, 3));
        market.settleBatch(3, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig3);
    }

    function test_batch_inactivePrecompileIsAnError() public {
        // An inactive precompile answers with success and EMPTY data: never a silent "true".
        vm.etch(PQC_VERIFY, "");
        B memory b = emptyBatch();
        bytes memory sig = oracleSig(1, b);
        vm.expectRevert(abi.encodeWithSelector(QorePrecompiles.PrecompileInactive.selector, PQC_VERIFY));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);

        vm.etch(PQC_KEYS, "");
        vm.expectRevert(abi.encodeWithSelector(QorePrecompiles.PrecompileInactive.selector, PQC_KEYS));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    // ------------------------------------------- conservation and caps

    function test_batch_conservation() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credits2(alice, 6 * MQOR, bob, 3 * MQOR);
        b.fee = uint128(2 * MQOR); // 9 + 2 > 10
        bytes memory sig = oracleSig(1, b);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.Conservation.selector, 9 * MQOR, 2 * MQOR, 10 * MQOR));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, b.fee, sig);
    }

    function test_batch_feeCap() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 5 * MQOR); // the protocol would keep 50% > 35%
        bytes memory sig = oracleSig(1, b);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.FeeTooHigh.selector, 5 * MQOR, 3.5e15));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    function test_batch_debitOverEscrow() public {
        uint256 id = newCampaign(10 * MQOR, 1 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 11 * MQOR, 5);
        b.credits = credit1(alice, 8 * MQOR);
        bytes memory sig = oracleSig(1, b);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.DebitOverEscrow.selector, id));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    function test_batch_debitOverPriceCap() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 41 * MQOR, 2); // 2 views x 20 mQOR max
        b.credits = credit1(alice, 30 * MQOR);
        bytes memory sig = oracleSig(1, b);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.DebitOverPriceCap.selector, id));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    function test_batch_dailyBudget_resetsNextDay() public {
        uint256 id = newCampaign(1 ether, 15 * MQOR);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 7 * MQOR);
        settle(1, b);
        bytes memory sig = oracleSig(2, b);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.DebitOverDailyBudget.selector, id));
        market.settleBatch(2, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
        skip(1 days);
        settle(2, b);
        assertEq(market.campaign(id).spent, 20 * MQOR);
    }

    function test_batch_viewerDailyCap_resetsNextDay() public {
        uint256 id = newCampaign(10 ether, 5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 200 * MQOR, 10);
        b.credits = credit1(alice, 140 * MQOR);
        settle(1, b);
        bytes memory sig = oracleSig(2, b); // 280 > 200 mQOR cap
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.CreditOverDailyCap.selector, alice));
        market.settleBatch(2, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
        skip(1 days);
        settle(2, b);
    }

    function test_batch_onlyProvenKeysEarn() public {
        address carol = makeAddr("carol");
        keys.setKey(carol, true, false, keyOf(carol)); // registered WITHOUT proof of possession
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(carol, 7 * MQOR);
        bytes memory sig = oracleSig(1, b);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.ViewerNotEligible.selector, carol));
        market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    // ------------------------------------------------------------ claims

    function _earn(address v, uint256 amount) internal returns (uint256 id) {
        id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, (amount * 10) / 7, 5);
        b.credits = credit1(v, amount);
        settle(market.lastEpoch() + 1, b);
    }

    function test_claim_stolenClassicalKeyIsNotEnough() public {
        _earn(alice, 70 * MQOR);
        skip(60);
        // The attacker controls alice's secp256k1 key but signs with an ML-DSA key of its own.
        bytes memory forged = sign(hex"a77ac4e7", market.claimMessage(alice, 10 * MQOR, 0));
        vm.prank(alice);
        vm.expectRevert(VeilAdsMarket.BadViewerSignature.selector);
        market.claim(alice, uint128(10 * MQOR), forged);
    }

    function test_claim_signatureWorksOnce() public {
        _earn(alice, 70 * MQOR);
        skip(60);
        bytes memory sig = claimSig(alice, 10 * MQOR);
        market.claim(alice, uint128(10 * MQOR), sig);
        vm.expectRevert(VeilAdsMarket.BadViewerSignature.selector);
        market.claim(alice, uint128(10 * MQOR), sig);
        assertEq(alice.balance, 10 * MQOR);
    }

    function test_claim_boundToAmountAndViewer() public {
        _earn(alice, 70 * MQOR);
        _earn(bob, 70 * MQOR);
        skip(60);
        bytes memory sig = claimSig(alice, 10 * MQOR);
        vm.expectRevert(VeilAdsMarket.BadViewerSignature.selector);
        market.claim(alice, uint128(20 * MQOR), sig);
        vm.expectRevert(VeilAdsMarket.BadViewerSignature.selector);
        market.claim(bob, uint128(10 * MQOR), sig);
    }

    function test_claim_onlyAfterHoldingPeriod() public {
        _earn(alice, 70 * MQOR);
        bytes memory sig = claimSig(alice, 10 * MQOR);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.ClaimOverUnlocked.selector, 10 * MQOR, 0));
        market.claim(alice, uint128(10 * MQOR), sig);
        skip(59);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.ClaimOverUnlocked.selector, 10 * MQOR, 0));
        market.claim(alice, uint128(10 * MQOR), sig);
        skip(1);
        market.claim(alice, uint128(10 * MQOR), sig);
    }

    function test_claim_requiresProvenViewerKey() public {
        _earn(alice, 70 * MQOR);
        skip(60);
        bytes memory sig = claimSig(alice, 10 * MQOR);
        keys.setKey(alice, true, false, keyOf(alice));
        vm.expectRevert(abi.encodeWithSelector(QorePrecompiles.PqcKeyNotProven.selector, alice));
        market.claim(alice, uint128(10 * MQOR), sig);
    }

    // ---------------------------------------------------------- bonds

    function test_bond_filledFromFirstEarnings_releasedLater() public {
        _earn(alice, 2 * MQOR);
        _earn(alice, 4 * MQOR);
        skip(60);
        // 50% of each credit until the 3 mQOR target: 1 + 2 = 3 in the bond, 3 unlocked.
        assertEq(bondOf(alice), 3 * MQOR);
        assertEq(claimable(alice), 3 * MQOR);
        _earn(alice, 4 * MQOR); // bond full: everything unlocks
        skip(60);
        assertEq(claimable(alice), 7 * MQOR);

        skip(600);
        assertEq(bondOf(alice), 0);
        assertEq(claimable(alice), 10 * MQOR);
        market.poke(alice);
        assertEq(market.viewerInfo(alice).unlocked, 10 * MQOR);
        assertTrue(market.viewerInfo(alice).bondReleased);
    }

    function test_slash_takesPendingAndBond_refundsAdvertiser() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 14 * MQOR, 5);
        b.credits = credit1(alice, 10 * MQOR);
        settle(1, b);
        uint256 escrowAfterDebit = market.campaign(id).escrow;

        // Next epoch, the watchdog flags alice: her pending earnings (incl. bond part) are slashed.
        B memory s = emptyBatch();
        s.slashes = new address[](1);
        s.slashes[0] = alice;
        s.refunds = new VeilAdsMarket.Refund[](1);
        s.refunds[0] = VeilAdsMarket.Refund(id, uint128(10 * MQOR));
        settle(2, s);

        assertEq(market.campaign(id).escrow, escrowAfterDebit + 10 * MQOR);
        assertEq(market.campaign(id).refunded, 10 * MQOR);
        assertTrue(market.viewerInfo(alice).flagged);
        assertEq(pendingOf(alice), 0);
        skip(60);
        assertEq(claimable(alice), 0);

        // A flagged account earns nothing more.
        B memory again = emptyBatch();
        again.debits = oneDebit(id, 14 * MQOR, 5);
        again.credits = credit1(alice, 10 * MQOR);
        bytes memory sig = oracleSig(3, again);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.ViewerFlagged.selector, alice));
        market.settleBatch(3, again.root, again.debits, again.credits, again.slashes, again.refunds, 0, sig);
    }

    function test_slash_refundsCappedBySlashed() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 14 * MQOR, 5);
        b.credits = credit1(alice, 10 * MQOR);
        settle(1, b);
        B memory s = emptyBatch();
        s.slashes = new address[](1);
        s.slashes[0] = alice;
        s.refunds = new VeilAdsMarket.Refund[](1);
        s.refunds[0] = VeilAdsMarket.Refund(id, uint128(11 * MQOR));
        bytes memory sig = oracleSig(2, s);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.RefundOverSlashed.selector, 11 * MQOR, 10 * MQOR));
        market.settleBatch(2, s.root, s.debits, s.credits, s.slashes, s.refunds, 0, sig);
    }

    // ------------------------------------------------------ challenges

    function test_challenge_freezes_thenUpheldRefundsAndVoids() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 7 * MQOR);
        settle(1, b);

        vm.prank(advertiser);
        market.challengeBatch{value: 0.05 ether}(1, id, keccak256("too many views"), b.debits);
        skip(120);
        assertEq(claimable(alice), 0, "frozen while challenged");

        uint256 before = advertiser.balance;
        market.resolveChallenge(1, true, b.debits);
        assertEq(market.campaign(id).escrow, 1 ether, "debit fully returned");
        assertEq(advertiser.balance - before, 0.05 ether, "bond returned");
        assertEq(pendingOf(alice), 0, "credits voided");
        assertEq(claimable(alice), 0);
        market.poke(alice);
        assertEq(market.viewerInfo(alice).pendingTotal, 0);
    }

    function test_challenge_rejectedUnfreezes() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 7 * MQOR);
        settle(1, b);
        vm.prank(advertiser);
        market.challengeBatch{value: 0.05 ether}(1, id, bytes32(0), b.debits);
        market.resolveChallenge(1, false, b.debits);
        skip(60);
        assertEq(claimable(alice), 4 * MQOR); // 7 minus a 3 mQOR bond part
        assertEq(market.treasuryFree(), 0.05 ether);
    }

    function test_challenge_rules() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        uint256 other = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 7 * MQOR);
        settle(1, b);

        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(VeilAdsMarket.NotAdvertiser.selector);
        market.challengeBatch{value: 0.05 ether}(1, id, bytes32(0), b.debits);

        vm.prank(advertiser);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.WrongChallengeBond.selector, 0.05 ether));
        market.challengeBatch{value: 0.01 ether}(1, id, bytes32(0), b.debits);

        vm.prank(advertiser); // a campaign that was not debited in that batch
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.NotChallengeable.selector, 1));
        market.challengeBatch{value: 0.05 ether}(1, other, bytes32(0), b.debits);

        skip(60);
        vm.prank(advertiser);
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.ChallengeWindowClosed.selector, 1));
        market.challengeBatch{value: 0.05 ether}(1, id, bytes32(0), b.debits);
    }

    /// A bot is slashed (advertiser refunded) and the same batch is later reversed:
    /// the advertiser must not be refunded twice for the same views.
    function test_challenge_afterSlash_noDoubleRefund() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 14 * MQOR, 5);
        b.credits = credits2(alice, 5 * MQOR, bob, 5 * MQOR);
        settle(1, b);

        B memory s = emptyBatch();
        s.slashes = new address[](1);
        s.slashes[0] = bob;
        s.refunds = new VeilAdsMarket.Refund[](1);
        s.refunds[0] = VeilAdsMarket.Refund(id, uint128(5 * MQOR));
        settle(2, s);

        vm.prank(advertiser);
        market.challengeBatch{value: 0.05 ether}(1, id, bytes32(0), b.debits);
        market.resolveChallenge(1, true, b.debits);

        // 14 debited = 5 refunded via the slash + 9 recovered on reversal.
        assertEq(market.campaign(id).escrow, 1 ether);
        assertEq(address(market).balance, 1 ether, "solvent: only escrow left");
    }

    // ------------------------------------------------------- treasury

    function test_fees_releasedOnlyAfterChallengeWindow() public {
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 7 * MQOR);
        settle(1, b);
        uint64[] memory epochs = new uint64[](1);
        epochs[0] = 1;
        vm.expectRevert(abi.encodeWithSelector(VeilAdsMarket.NotFinal.selector, 1));
        market.releaseFees(epochs);
        skip(61);
        market.releaseFees(epochs);
        market.withdrawTreasury();
        assertEq(treasury.balance, 3 * MQOR);
    }

    // --------------------------------------------- cross-VM (stretch)

    function test_anchor_writesReceiptNoteAtomically() public {
        market.setAnchor(true, "qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8");
        uint256 id = newCampaign(1 ether, 0.5 ether);
        B memory b = emptyBatch();
        b.root = bytes32(uint256(0xabc));
        b.debits = oneDebit(id, 10 * MQOR, 5);
        b.credits = credit1(alice, 7 * MQOR);
        settle(1, b);
        assertEq(bridge.calls(), 1);
        assertEq(bridge.lastVm(), 1);
        assertEq(
            string(bridge.lastPayload()),
            '{"record":{"note":"veilads epoch 1 root 0x0000000000000000000000000000000000000000000000000000000000000abc"}}'
        );

        bridge.setMode(1); // the Native side refuses: the whole batch reverts
        bytes memory sig = oracleSig(2, b);
        vm.expectRevert();
        market.settleBatch(2, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
        bridge.setMode(2); // an inactive bridge answers empty: an error, not success
        vm.expectRevert(VeilAdsMarket.BridgeNotActive.selector);
        market.settleBatch(2, b.root, b.debits, b.credits, b.slashes, b.refunds, 0, sig);
    }

    // ------------------------------------------------------------ admin

    function test_params_hardBounds() public {
        VeilAdsMarket.Params memory p = defaultParams();
        p.holdingPeriod = 5;
        vm.expectRevert(VeilAdsMarket.BadParams.selector);
        market.setParams(p);
        p = defaultParams();
        p.maxFeeBps = 6000;
        vm.expectRevert(VeilAdsMarket.BadParams.selector);
        market.setParams(p);
        vm.prank(alice);
        vm.expectRevert(VeilAdsMarket.NotOwner.selector);
        market.setParams(defaultParams());
    }

    // ------------------------------------------------------------- fuzz

    /// Whatever split the Oracle signs, either the batch is refused or the
    /// contract stays exactly solvent.
    function testFuzz_batchConservation(uint96 debit, uint96 toAlice, uint96 toBob, uint96 fee) public {
        uint256 id = newCampaign(10 ether, 10 ether);
        debit = uint96(bound(debit, 1, 100 * MQOR));
        B memory b = emptyBatch();
        b.debits = oneDebit(id, debit, 5);
        b.credits = credits2(alice, toAlice % (200 * MQOR), bob, toBob % (200 * MQOR));
        b.fee = uint128(fee % (100 * MQOR));
        bytes memory sig = oracleSig(1, b);
        try market.settleBatch(1, b.root, b.debits, b.credits, b.slashes, b.refunds, b.fee, sig) {
            uint256 credits = b.credits[0].amount + b.credits[1].amount;
            assertLe(credits + b.fee, debit);
            assertEq(address(market).balance, market.campaign(id).escrow + credits + (debit - credits));
        } catch {}
    }
}
