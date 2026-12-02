// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {VeilAdsMarket} from "../src/VeilAdsMarket.sol";
import {MockPqc, MockBridge} from "./Mocks.sol";

abstract contract Base is Test {
    address constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address constant PQC_KEYS = 0x0000000000000000000000000000000000000a02;
    address constant BRIDGE = 0x0000000000000000000000000000000000000901;

    uint256 constant MQOR = 1e15;

    VeilAdsMarket market;
    MockPqc keys;
    MockBridge bridge;

    address oracle = makeAddr("oracle");
    address treasury = makeAddr("treasury");
    address advertiser = makeAddr("advertiser");
    address agent = makeAddr("agent");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address relayer = makeAddr("relayer");

    bytes constant ORACLE_KEY = hex"0aac1e";

    function setUp() public virtual {
        MockPqc impl = new MockPqc();
        vm.etch(PQC_VERIFY, address(impl).code);
        vm.etch(PQC_KEYS, address(impl).code);
        keys = MockPqc(PQC_KEYS);
        MockBridge b = new MockBridge();
        vm.etch(BRIDGE, address(b).code);
        bridge = MockBridge(BRIDGE);

        keys.setKey(oracle, true, true, ORACLE_KEY);
        keys.setKey(alice, true, true, keyOf(alice));
        keys.setKey(bob, true, true, keyOf(bob));

        market = new VeilAdsMarket(oracle, treasury, defaultParams());
        vm.deal(advertiser, 100 ether);
        vm.warp(1_800_000_000);
    }

    function defaultParams() internal pure returns (VeilAdsMarket.Params memory p) {
        p.holdingPeriod = 60;
        p.bondReleaseDelay = 600;
        p.bondTarget = uint128(3 * MQOR);
        p.bondShareBps = 5000;
        p.viewerDailyCap = uint128(200 * MQOR);
        p.maxPricePerView = uint128(20 * MQOR);
        p.maxFeeBps = 3500;
        p.challengeBond = 0.05 ether;
    }

    function keyOf(address a) internal pure returns (bytes memory) {
        return abi.encodePacked("mldsa-key-of-", a);
    }

    /// Mock ML-DSA-87 signature by `key` over `message`.
    function sign(bytes memory key, bytes memory message) internal pure returns (bytes memory) {
        return abi.encodePacked(keccak256(abi.encodePacked("ok", key, message)));
    }

    function newCampaign(uint256 escrow, uint256 dailyBudget) internal returns (uint256 id) {
        vm.prank(advertiser);
        id = market.createCampaign{value: escrow}(agent, uint128(dailyBudget), keccak256("answers"), keccak256("meta"));
    }

    // ---- batch builders

    struct B {
        VeilAdsMarket.Debit[] debits;
        VeilAdsMarket.Credit[] credits;
        address[] slashes;
        VeilAdsMarket.Refund[] refunds;
        uint128 fee;
        bytes32 root;
    }

    function emptyBatch() internal pure returns (B memory b) {
        b.debits = new VeilAdsMarket.Debit[](0);
        b.credits = new VeilAdsMarket.Credit[](0);
        b.slashes = new address[](0);
        b.refunds = new VeilAdsMarket.Refund[](0);
        b.root = keccak256("receipts");
    }

    function oneDebit(uint256 id, uint256 amount, uint32 views) internal pure returns (VeilAdsMarket.Debit[] memory d) {
        d = new VeilAdsMarket.Debit[](1);
        d[0] = VeilAdsMarket.Debit(id, uint128(amount), views);
    }

    function credits2(address a, uint256 x, address b, uint256 y)
        internal
        pure
        returns (VeilAdsMarket.Credit[] memory c)
    {
        c = new VeilAdsMarket.Credit[](2);
        c[0] = VeilAdsMarket.Credit(a, uint128(x));
        c[1] = VeilAdsMarket.Credit(b, uint128(y));
    }

    function credit1(address a, uint256 x) internal pure returns (VeilAdsMarket.Credit[] memory c) {
        c = new VeilAdsMarket.Credit[](1);
        c[0] = VeilAdsMarket.Credit(a, uint128(x));
    }

    function oracleSig(uint64 epoch, B memory b) internal view returns (bytes memory) {
        return sign(ORACLE_KEY, market.batchMessage(epoch, b.root, b.debits, b.credits, b.slashes, b.refunds, b.fee));
    }

    function settle(uint64 epoch, B memory b) internal {
        bytes memory sig = oracleSig(epoch, b);
        vm.prank(relayer);
        market.settleBatch(epoch, b.root, b.debits, b.credits, b.slashes, b.refunds, b.fee, sig);
    }

    function claimSig(address v, uint256 amount) internal view returns (bytes memory) {
        (,,,, uint64 nonce,) = market.balances(v);
        return sign(keyOf(v), market.claimMessage(v, amount, nonce));
    }

    function claimable(address v) internal view returns (uint256 c) {
        (c,,,,,) = market.balances(v);
    }

    function pendingOf(address v) internal view returns (uint256 p) {
        (, p,,,,) = market.balances(v);
    }

    function bondOf(address v) internal view returns (uint256 b) {
        (,, b,,,) = market.balances(v);
    }
}
