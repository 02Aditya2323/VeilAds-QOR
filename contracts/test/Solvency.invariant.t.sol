// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console2} from "forge-std/Test.sol";
import {VeilAdsMarket} from "../src/VeilAdsMarket.sol";
import {MockPqc} from "./Mocks.sol";

/// Drives the market with random campaigns, Oracle batches (debits, credits,
/// slashes, refunds), time, claims, challenges and treasury moves.
contract Handler is Test {
    VeilAdsMarket public market;
    MockPqc keys;
    bytes constant ORACLE_KEY = hex"0aac1e";
    address public advertiser = makeAddr("inv-advertiser");
    address[] public viewers;
    uint256[] public campaignIds;
    uint64[] public epochs;
    mapping(uint64 => VeilAdsMarket.Debit[]) internal debitsOf;
    // ghost counters: prove the run exercised real state changes
    uint256 public okBatches;
    uint256 public okClaims;
    uint256 public okSlashes;
    uint256 public okChallenges;

    constructor(VeilAdsMarket m, MockPqc k) {
        market = m;
        keys = k;
        for (uint256 i; i < 6; ++i) {
            address v = makeAddr(string.concat("v", vm.toString(i)));
            keys.setKey(v, true, true, abi.encodePacked("k", v));
            viewers.push(v);
        }
        vm.deal(advertiser, 1_000_000 ether);
    }

    function viewerCount() external view returns (uint256) {
        return viewers.length;
    }

    function campaignCount() external view returns (uint256) {
        return campaignIds.length;
    }

    function epochCount() external view returns (uint256) {
        return epochs.length;
    }

    function _sign(bytes memory key, bytes memory m) internal pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encodePacked("ok", key, m)));
    }

    function create(uint96 escrow) external {
        escrow = uint96(bound(escrow, 1e15, 10 ether));
        vm.prank(advertiser);
        campaignIds.push(market.createCampaign{value: escrow}(advertiser, 1000 ether, 0, 0));
    }

    function batch(uint256 seed, uint96 debit, uint16 viewerShareBps, bool slash, uint96 refund) external {
        if (campaignIds.length == 0) return;
        uint256 id = campaignIds[seed % campaignIds.length];
        uint256 escrow = market.campaign(id).escrow;
        if (escrow == 0) return;
        debit = uint96(bound(debit, 1, escrow < 50e15 ? escrow : 50e15));
        VeilAdsMarket.Debit[] memory d = new VeilAdsMarket.Debit[](1);
        d[0] = VeilAdsMarket.Debit(id, debit, 10);
        uint256 share = bound(viewerShareBps, 6500, 10_000);
        uint256 total = (uint256(debit) * share) / 10_000;
        address a = viewers[seed % viewers.length];
        address b = viewers[(seed / 7) % viewers.length];
        if (market.viewerInfo(a).flagged || market.viewerInfo(b).flagged) return;
        slash = slash && seed % 5 == 0;
        VeilAdsMarket.Credit[] memory c = new VeilAdsMarket.Credit[](2);
        c[0] = VeilAdsMarket.Credit(a, uint128(total / 2));
        c[1] = VeilAdsMarket.Credit(b, uint128(total - total / 2));
        address[] memory s = new address[](slash ? 1 : 0);
        VeilAdsMarket.Refund[] memory r = new VeilAdsMarket.Refund[](slash ? 1 : 0);
        if (slash) {
            s[0] = viewers[(seed / 13) % viewers.length];
            (, uint256 pending, uint256 bond,,,) = market.balances(s[0]);
            r[0] = VeilAdsMarket.Refund(id, uint128(bound(refund, 0, pending + bond)));
        }
        uint64 epoch = market.lastEpoch() + 1;
        bytes memory sig = _sign(ORACLE_KEY, market.batchMessage(epoch, bytes32(seed), d, c, s, r, 0));
        try market.settleBatch(epoch, bytes32(seed), d, c, s, r, 0, sig) {
            epochs.push(epoch);
            debitsOf[epoch].push(d[0]);
            okBatches++;
            if (slash) okSlashes++;
        } catch {}
    }

    function warp(uint32 dt) external {
        skip(bound(dt, 1, 400));
    }

    function claim(uint256 seed, uint96 amount) external {
        address v = viewers[seed % viewers.length];
        (uint256 claimable,,,, uint64 nonce,) = market.balances(v);
        if (claimable == 0) return;
        amount = uint96(bound(amount, 1, claimable));
        bytes memory sig = _sign(abi.encodePacked("k", v), market.claimMessage(v, amount, nonce));
        market.claim(v, amount, sig);
        okClaims++;
    }

    function challenge(uint256 seed, bool upheld) external {
        if (epochs.length == 0) return;
        uint64 e = epochs[seed % epochs.length];
        VeilAdsMarket.Debit[] memory d = debitsOf[e];
        if (block.timestamp >= market.batchInfo(e).challengeDeadline) return;
        vm.deal(advertiser, 1_000_000 ether);
        vm.prank(advertiser);
        try market.challengeBatch{value: 0.05 ether}(e, d[0].campaignId, bytes32(0), d) {
            market.resolveChallenge(e, upheld, d);
            okChallenges++;
        } catch {}
    }

    function treasury(uint256 seed) external {
        if (epochs.length == 0) return;
        uint64[] memory one = new uint64[](1);
        one[0] = epochs[seed % epochs.length];
        try market.releaseFees(one) {} catch {}
        if (market.treasuryFree() > 0) market.withdrawTreasury();
    }
}

contract SolvencyInvariant is Test {
    VeilAdsMarket market;
    Handler handler;

    function setUp() public {
        MockPqc impl = new MockPqc();
        vm.etch(0x0000000000000000000000000000000000000a01, address(impl).code);
        vm.etch(0x0000000000000000000000000000000000000a02, address(impl).code);
        MockPqc keys = MockPqc(0x0000000000000000000000000000000000000a02);
        address oracle = makeAddr("oracle");
        keys.setKey(oracle, true, true, hex"0aac1e");
        VeilAdsMarket.Params memory p;
        p.holdingPeriod = 60;
        p.bondReleaseDelay = 300;
        p.bondTarget = 3e15;
        p.bondShareBps = 5000;
        p.viewerDailyCap = 1000 ether;
        p.maxPricePerView = 10 ether;
        p.maxFeeBps = 3500;
        p.challengeBond = 0.05 ether;
        market = new VeilAdsMarket(oracle, makeAddr("treasury"), p);
        // The handler resolves challenges, so it is the arbiter (owner).
        handler = new Handler(market, keys);
        market.setOwner(address(handler));
        targetContract(address(handler));
    }

    /// The contract holds exactly what it owes: escrows + every viewer's
    /// claimable, pending and bond + the treasury (free and not yet released).
    function invariant_exactlySolvent() public view {
        uint256 liabilities = market.treasuryFree();
        for (uint256 i; i < handler.campaignCount(); ++i) {
            liabilities += market.campaign(handler.campaignIds(i)).escrow;
        }
        for (uint256 i; i < handler.viewerCount(); ++i) {
            (uint256 claimable, uint256 pending, uint256 bond,,,) = market.balances(handler.viewers(i));
            liabilities += claimable + pending + bond;
        }
        for (uint256 i; i < handler.epochCount(); ++i) {
            VeilAdsMarket.BatchInfo memory b = market.batchInfo(handler.epochs(i));
            if (b.status == VeilAdsMarket.BatchStatus.Posted && !b.treasuryClaimed) liabilities += b.treasuryPart;
        }
        assertEq(address(market).balance, liabilities);
    }

    function afterInvariant() external view {
        // Not vacuous: real batches, claims and challenges happened in the runs.
        assertGt(handler.okBatches(), 0, "no batch settled");
        console2.log("batches", handler.okBatches(), "slashing batches", handler.okSlashes());
        console2.log("claims", handler.okClaims(), "challenges", handler.okChallenges());
    }
}
