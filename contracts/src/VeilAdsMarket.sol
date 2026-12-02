// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {QorePrecompiles} from "./QorePrecompiles.sol";

/// @title VeilAdsMarket
/// @notice Escrow, settlement and payouts for VeilAds, an ad network that pays
///         viewers for verified attention and never learns who they are.
///
/// What lives here, and what deliberately does not:
///  - Campaign escrow, daily budgets, and fingerprints (commitments) of the
///    sealed bids and of the sealed answer key. Never bids, targeting, prices
///    or answers: those travel only inside QoreSeal (ML-KEM-1024) envelopes.
///  - Netting batches from the Attention Oracle: per-campaign DEBITS and
///    per-viewer CREDITS in two separate lists that are not linked to each
///    other, so the public ledger never says "campaign X paid viewer Y".
///    A batch is accepted only with the Oracle's ML-DSA-87 signature, checked
///    on chain by the pqcVerify precompile against the key the Oracle
///    registered (with proof of possession) in the chain's own key registry.
///  - The contract does not trust the Oracle with custody: it enforces escrow,
///    daily budgets, the per-view price cap, viewer daily caps, conservation
///    (credits + fee <= debits), the holding period and challenges.
///  - Viewer cash-out authorised by the VIEWER's ML-DSA-87 signature, so a
///    stolen secp256k1 key cannot claim. Anyone (the relayer) may submit it;
///    the money always goes to the viewer.
///  - An earnings bond filled from a viewer's first earnings (no deposit),
///    slashed when the Oracle's watchdog flags the account.
///
/// Signed messages follow the QDayVault pattern: a fixed tag, the chain id,
/// this contract, the recipient(s), the amount(s) and a nonce.
contract VeilAdsMarket {
    using QorePrecompiles for address;

    // ------------------------------------------------------------------ types

    struct Campaign {
        address advertiser;
        address agent; // bidder agent allowed to commit bid roots for this campaign
        uint128 escrow; // remaining escrow, wei
        uint128 spent; // gross spend over the campaign's life
        uint128 dailyBudget; // wei per UTC day
        uint128 spentToday;
        uint128 refunded; // returned from slashed fraud
        uint64 day; // UTC day index of spentToday
        uint64 createdAt;
        uint64 pausedAt; // 0 while live
        uint64 verifiedViews;
        bytes32 answerKeyHash; // fingerprint of the answer key sealed to the Oracle
        bytes32 metaHash; // fingerprint of the public creative metadata
    }

    struct Viewer {
        uint128 unlocked; // claimable now
        uint128 bond; // locked earnings bond (refundable)
        uint128 pendingTotal; // sum of pending entries not yet processed
        uint128 earnedToday; // gross credits in the current UTC day
        uint128 bondCommitted; // bond + bond parts still pending
        uint128 lifetimeEarned;
        uint128 lifetimeClaimed;
        uint64 day;
        uint64 bondSince; // time of the first credit
        uint64 nonce; // claim nonce
        uint32 head; // first unprocessed pending entry
        bool flagged;
        bool bondReleased;
    }

    /// One credit waiting out the holding period. One storage slot.
    struct Pending {
        uint96 amount;
        uint96 bondPart;
        uint32 unlockAt;
        uint32 epoch;
    }

    struct Debit {
        uint256 campaignId;
        uint128 amount;
        uint32 views;
    }

    struct Credit {
        address viewer;
        uint128 amount;
    }

    struct Refund {
        uint256 campaignId;
        uint128 amount;
    }

    enum BatchStatus {
        None,
        Posted,
        Challenged,
        Reversed
    }

    struct BatchInfo {
        bytes32 receiptsRoot; // Merkle root of the accepted (sealed) receipts, for audit
        bytes32 debitsHash; // keccak256(abi.encode(debits)), to reverse a batch on a challenge
        uint128 totalDebits;
        uint128 totalCredits;
        uint128 treasuryPart; // debits - credits, released to the treasury after the challenge window
        uint128 slashedOut; // credits of this batch already taken by slashing (not refundable twice)
        uint64 postedAt;
        uint64 challengeDeadline;
        uint32 views;
        BatchStatus status;
        bool treasuryClaimed;
        address challenger;
        uint256 challengedCampaign;
    }

    struct BidRoot {
        address committer;
        uint64 committedAt;
        uint32 count;
    }

    struct Params {
        uint64 holdingPeriod; // seconds a credit stays pending (and challengeable)
        uint64 bondReleaseDelay; // seconds after the first credit before the bond is refunded
        uint128 bondTarget; // wei
        uint16 bondShareBps; // share of each credit that fills the bond until bondTarget
        uint128 viewerDailyCap; // wei of gross credits per viewer per UTC day
        uint128 maxPricePerView; // hard cap per verified view, wei
        uint16 maxFeeBps; // protocol share of a batch's debits may not exceed this
        uint128 challengeBond; // wei an advertiser stakes to challenge a batch
    }

    // ---------------------------------------------------------------- storage

    bytes public constant BATCH_TAG = "VeilAds:batch:v1";
    bytes public constant CLAIM_TAG = "VeilAds:claim:v1";
    uint256 internal constant MAX_PROCESS = 64;

    address public owner;
    address public oracle;
    address public treasury;
    Params public params;

    uint256 public campaignCount;
    mapping(uint256 => Campaign) internal _campaigns;
    /// committer => root => commitment. Keyed by committer so nobody can front-run
    /// an agent's root and have it attributed to themselves.
    mapping(address => mapping(bytes32 => BidRoot)) public bidRoots;

    mapping(address => Viewer) internal _viewers;
    mapping(address => Pending[]) internal _pending;

    uint64 public lastEpoch;
    mapping(uint64 => BatchInfo) public batches;

    /// Funds the treasury may withdraw now (slashing remainders, forfeited challenge bonds,
    /// released batch fees).
    uint128 public treasuryFree;

    // Cross-VM receipt (stretch): after a batch, write a note to the governance-approved
    // `qday-receipts` Native contract through the bridge precompile, atomically.
    bool public anchorEnabled;
    string public anchorContract;

    uint256 private _lock = 1;

    // ----------------------------------------------------------------- events

    event CampaignCreated(
        uint256 indexed id,
        address indexed advertiser,
        address agent,
        uint256 escrow,
        uint256 dailyBudget,
        bytes32 answerKeyHash,
        bytes32 metaHash
    );
    event CampaignFunded(uint256 indexed id, uint256 amount, uint256 escrow);
    event CampaignPaused(uint256 indexed id, bool paused);
    event CampaignAgentSet(uint256 indexed id, address agent);
    event CampaignBudgetSet(uint256 indexed id, uint256 dailyBudget);
    event CampaignWithdrawn(uint256 indexed id, uint256 amount);
    event BidRootCommitted(bytes32 indexed root, address indexed committer, uint32 count);
    event BatchSettled(
        uint64 indexed epoch,
        bytes32 receiptsRoot,
        uint256 totalDebits,
        uint256 totalCredits,
        uint256 slashed,
        uint256 refunded,
        uint32 views,
        uint32 campaigns,
        uint32 viewers
    );
    event CampaignDebited(uint256 indexed id, uint64 indexed epoch, uint256 amount, uint32 views);
    event ViewerSlashed(address indexed viewer, uint64 indexed epoch, uint256 amount);
    event CampaignRefunded(uint256 indexed id, uint64 indexed epoch, uint256 amount);
    event Claimed(address indexed viewer, uint256 amount, uint64 nonce, address submitter);
    event BondReleased(address indexed viewer, uint256 amount);
    event BatchChallenged(uint64 indexed epoch, uint256 indexed campaignId, address challenger, bytes32 reasonHash);
    event ChallengeResolved(uint64 indexed epoch, bool upheld);
    event EpochAnchored(uint64 indexed epoch, string note);
    event OracleSet(address oracle);
    event ParamsSet(Params params);
    event OwnerSet(address owner);
    event TreasurySet(address treasury);
    event TreasuryWithdrawn(address to, uint256 amount);

    // ----------------------------------------------------------------- errors

    error NotOwner();
    error NotAdvertiser();
    error Reentrancy();
    error BadParams();
    error ZeroAmount();
    error UnknownCampaign(uint256 id);
    error CampaignLive(uint256 id);
    error SettlementGrace(uint256 id, uint256 availableAt);
    error RootExists(bytes32 root);
    error BadEpoch(uint64 expected, uint64 got);
    error BadOracleSignature();
    error BadViewerSignature();
    error DebitOverEscrow(uint256 id);
    error DebitOverDailyBudget(uint256 id);
    error DebitOverPriceCap(uint256 id);
    error CreditOverDailyCap(address viewer);
    error ViewerFlagged(address viewer);
    error ViewerNotEligible(address viewer);
    error Conservation(uint256 credits, uint256 fee, uint256 debits);
    error FeeTooHigh(uint256 fee, uint256 max);
    error RefundOverSlashed(uint256 refunds, uint256 slashed);
    error ClaimOverUnlocked(uint256 amount, uint256 unlocked);
    error TransferFailed();
    error NotChallengeable(uint64 epoch);
    error ChallengeWindowClosed(uint64 epoch);
    error WrongChallengeBond(uint256 required);
    error NotChallenged(uint64 epoch);
    error DebitsMismatch();
    error NotFinal(uint64 epoch);
    error BadNote();
    error BridgeCallFailed(bytes ret);
    error BridgeNotActive();

    // ---------------------------------------------------------------- set-up

    constructor(address oracle_, address treasury_, Params memory p) {
        owner = msg.sender;
        oracle = oracle_;
        treasury = treasury_;
        _setParams(p);
        emit OwnerSet(msg.sender);
        emit OracleSet(oracle_);
        emit TreasurySet(treasury_);
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    function setOwner(address o) external onlyOwner {
        owner = o;
        emit OwnerSet(o);
    }

    /// The Oracle's key is never stored: it is read from the chain's key registry
    /// on every batch, so a rotation (MsgRotatePQCKey) is followed automatically.
    function setOracle(address o) external onlyOwner {
        oracle = o;
        emit OracleSet(o);
    }

    function setTreasury(address t) external onlyOwner {
        treasury = t;
        emit TreasurySet(t);
    }

    function setParams(Params calldata p) external onlyOwner {
        _setParams(p);
    }

    function _setParams(Params memory p) internal {
        // Hard bounds the owner cannot leave.
        if (
            p.holdingPeriod < 30 || p.holdingPeriod > 30 days || p.bondReleaseDelay > 365 days
                || p.bondShareBps > 10_000 || p.maxFeeBps > 5_000 || p.maxPricePerView == 0
                || p.viewerDailyCap == 0 || p.viewerDailyCap > type(uint96).max || p.bondTarget > p.viewerDailyCap
        ) revert BadParams();
        params = p;
        emit ParamsSet(p);
    }

    function setAnchor(bool enabled, string calldata nativeContract) external onlyOwner {
        anchorEnabled = enabled;
        anchorContract = nativeContract;
    }

    // ------------------------------------------------------------- campaigns

    /// Open a campaign with `msg.value` as escrow. Only fingerprints go on chain:
    /// `answerKeyHash` commits to the answer key the advertiser sealed to the
    /// Oracle (so answers cannot change later), `metaHash` to the public creative.
    function createCampaign(address agent, uint128 dailyBudget, bytes32 answerKeyHash, bytes32 metaHash)
        external
        payable
        returns (uint256 id)
    {
        if (msg.value == 0 || dailyBudget == 0) revert ZeroAmount();
        id = ++campaignCount;
        Campaign storage c = _campaigns[id];
        c.advertiser = msg.sender;
        c.agent = agent;
        c.escrow = uint128(msg.value);
        c.dailyBudget = dailyBudget;
        c.createdAt = uint64(block.timestamp);
        c.answerKeyHash = answerKeyHash;
        c.metaHash = metaHash;
        emit CampaignCreated(id, msg.sender, agent, msg.value, dailyBudget, answerKeyHash, metaHash);
    }

    function topUp(uint256 id) external payable {
        Campaign storage c = _campaign(id);
        if (msg.value == 0) revert ZeroAmount();
        c.escrow += uint128(msg.value);
        emit CampaignFunded(id, msg.value, c.escrow);
    }

    function setPaused(uint256 id, bool paused) external {
        Campaign storage c = _ownCampaign(id);
        c.pausedAt = paused ? uint64(block.timestamp) : 0;
        emit CampaignPaused(id, paused);
    }

    function setAgent(uint256 id, address agent) external {
        _ownCampaign(id).agent = agent;
        emit CampaignAgentSet(id, agent);
    }

    function setDailyBudget(uint256 id, uint128 dailyBudget) external {
        if (dailyBudget == 0) revert ZeroAmount();
        _ownCampaign(id).dailyBudget = dailyBudget;
        emit CampaignBudgetSet(id, dailyBudget);
    }

    /// Take back the remaining escrow. The campaign must be paused for a full
    /// holding period first, so views already watched can still be settled.
    function withdrawRemaining(uint256 id) external nonReentrant {
        Campaign storage c = _ownCampaign(id);
        if (c.pausedAt == 0) revert CampaignLive(id);
        uint256 availableAt = uint256(c.pausedAt) + params.holdingPeriod;
        if (block.timestamp < availableAt) revert SettlementGrace(id, availableAt);
        uint128 amount = c.escrow;
        if (amount == 0) revert ZeroAmount();
        c.escrow = 0;
        emit CampaignWithdrawn(id, amount);
        _send(c.advertiser, amount);
    }

    /// A bidder agent commits the Merkle root of a round of sealed standing bids.
    /// Leaves are keccak256(abi.encode(campaignId, viewer, keccak256(bidBytes))): the
    /// bid itself (price, targeting, salt) stays sealed. The Oracle later checks a
    /// viewer's bid openings against these roots and their committer.
    function commitBidRoot(bytes32 root, uint32 count) external {
        if (bidRoots[msg.sender][root].committedAt != 0) revert RootExists(root);
        bidRoots[msg.sender][root] = BidRoot(msg.sender, uint64(block.timestamp), count);
        emit BidRootCommitted(root, msg.sender, count);
    }

    // ------------------------------------------------------------ settlement

    /// The exact bytes the Oracle signs (ML-DSA-87) for batch `epoch`.
    function batchMessage(
        uint64 epoch,
        bytes32 receiptsRoot,
        Debit[] calldata debits,
        Credit[] calldata credits,
        address[] calldata slashes,
        Refund[] calldata refunds,
        uint128 protocolFee
    ) public view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encode(receiptsRoot, debits, credits, slashes, refunds, protocolFee));
        return abi.encodePacked(BATCH_TAG, block.chainid, address(this), epoch, digest);
    }

    /// Accept one netting batch from the Attention Oracle. Anyone may submit it:
    /// what authorises it is the Oracle's ML-DSA-87 signature.
    function settleBatch(
        uint64 epoch,
        bytes32 receiptsRoot,
        Debit[] calldata debits,
        Credit[] calldata credits,
        address[] calldata slashes,
        Refund[] calldata refunds,
        uint128 protocolFee,
        bytes calldata oracleSig
    ) external nonReentrant {
        if (epoch != lastEpoch + 1) revert BadEpoch(lastEpoch + 1, epoch);
        {
            bytes memory pubkey = QorePrecompiles.provenKey(oracle);
            bytes memory message = batchMessage(epoch, receiptsRoot, debits, credits, slashes, refunds, protocolFee);
            if (!QorePrecompiles.verify(pubkey, oracleSig, message)) revert BadOracleSignature();
        }
        lastEpoch = epoch;

        (uint256 totalDebits, uint32 views) = _applyDebits(epoch, debits);
        uint256 totalCredits = _applyCredits(epoch, credits);
        if (totalCredits + protocolFee > totalDebits) revert Conservation(totalCredits, protocolFee, totalDebits);
        uint256 maxFee = (totalDebits * params.maxFeeBps) / 10_000;
        if (totalDebits - totalCredits > maxFee) revert FeeTooHigh(totalDebits - totalCredits, maxFee);

        uint256 slashed = _applySlashes(epoch, slashes);
        uint256 refunded = _applyRefunds(epoch, refunds);
        if (refunded > slashed) revert RefundOverSlashed(refunded, slashed);
        treasuryFree += uint128(slashed - refunded);

        BatchInfo storage b = batches[epoch];
        b.receiptsRoot = receiptsRoot;
        b.debitsHash = keccak256(abi.encode(debits));
        b.totalDebits = uint128(totalDebits);
        b.totalCredits = uint128(totalCredits);
        b.treasuryPart = uint128(totalDebits - totalCredits);
        b.postedAt = uint64(block.timestamp);
        b.challengeDeadline = uint64(block.timestamp + params.holdingPeriod);
        b.views = views;
        b.status = BatchStatus.Posted;

        emit BatchSettled(
            epoch,
            receiptsRoot,
            totalDebits,
            totalCredits,
            slashed,
            refunded,
            views,
            uint32(debits.length),
            uint32(credits.length)
        );

        if (anchorEnabled) _anchor(epoch, receiptsRoot);
    }

    function _applyDebits(uint64 epoch, Debit[] calldata debits) internal returns (uint256 total, uint32 views) {
        uint64 today = uint64(block.timestamp / 1 days);
        uint128 cap = params.maxPricePerView;
        for (uint256 i; i < debits.length; ++i) {
            Debit calldata d = debits[i];
            Campaign storage c = _campaign(d.campaignId);
            if (d.amount > c.escrow) revert DebitOverEscrow(d.campaignId);
            if (uint256(d.amount) > uint256(d.views) * cap) revert DebitOverPriceCap(d.campaignId);
            if (c.day != today) {
                c.day = today;
                c.spentToday = 0;
            }
            if (c.spentToday + d.amount > c.dailyBudget) revert DebitOverDailyBudget(d.campaignId);
            c.escrow -= d.amount;
            c.spent += d.amount;
            c.spentToday += d.amount;
            c.verifiedViews += d.views;
            total += d.amount;
            views += d.views;
            emit CampaignDebited(d.campaignId, epoch, d.amount, d.views);
        }
    }

    function _applyCredits(uint64 epoch, Credit[] calldata credits) internal returns (uint256 total) {
        Params memory p = params;
        uint64 today = uint64(block.timestamp / 1 days);
        for (uint256 i; i < credits.length; ++i) {
            Credit calldata k = credits[i];
            if (k.amount == 0) continue;
            Viewer storage v = _viewers[k.viewer];
            if (v.flagged) revert ViewerFlagged(k.viewer);
            // Gate: only accounts with a registered ML-DSA-87 key, registered with a
            // verified proof of possession, can earn.
            if (!QorePrecompiles.hasProvenKey(k.viewer)) revert ViewerNotEligible(k.viewer);
            _process(k.viewer, v);
            if (v.day != today) {
                v.day = today;
                v.earnedToday = 0;
            }
            if (v.earnedToday + k.amount > p.viewerDailyCap) revert CreditOverDailyCap(k.viewer);
            v.earnedToday += k.amount;
            v.lifetimeEarned += k.amount;

            uint128 bondPart;
            if (!v.bondReleased && v.bondCommitted < p.bondTarget) {
                bondPart = uint128((uint256(k.amount) * p.bondShareBps) / 10_000);
                uint128 room = p.bondTarget - v.bondCommitted;
                if (bondPart > room) bondPart = room;
                v.bondCommitted += bondPart;
            }
            if (v.bondSince == 0) v.bondSince = uint64(block.timestamp);
            v.pendingTotal += k.amount;
            _pending[k.viewer].push(
                Pending({
                    amount: uint96(k.amount),
                    bondPart: uint96(bondPart),
                    unlockAt: uint32(block.timestamp + p.holdingPeriod),
                    epoch: uint32(epoch)
                })
            );
            total += k.amount;
        }
    }

    /// Flagged accounts lose their pending earnings and their bond.
    function _applySlashes(uint64 epoch, address[] calldata slashes) internal returns (uint256 total) {
        for (uint256 i; i < slashes.length; ++i) {
            address who = slashes[i];
            Viewer storage v = _viewers[who];
            if (v.flagged) continue;
            // Credits that already cleared the holding period are the viewer's; the
            // watchdog acts during the holding period, on what is still pending.
            _process(who, v);
            v.flagged = true;
            Pending[] storage q = _pending[who];
            uint256 amount = v.bond;
            for (uint256 j = v.head; j < q.length; ++j) {
                Pending memory e = q[j];
                BatchInfo storage eb = batches[e.epoch];
                if (eb.status == BatchStatus.Reversed) continue;
                eb.slashedOut += e.amount;
                amount += e.amount;
                delete q[j];
            }
            v.head = uint32(q.length);
            v.bond = 0;
            v.bondCommitted = 0;
            v.pendingTotal = 0;
            total += amount;
            emit ViewerSlashed(who, epoch, amount);
        }
    }

    /// Advertisers whose escrow paid for the flagged accounts' views are refunded
    /// out of what was slashed; the Oracle knows the split, the contract caps it.
    function _applyRefunds(uint64 epoch, Refund[] calldata refunds) internal returns (uint256 total) {
        for (uint256 i; i < refunds.length; ++i) {
            Campaign storage c = _campaign(refunds[i].campaignId);
            c.escrow += refunds[i].amount;
            c.refunded += refunds[i].amount;
            total += refunds[i].amount;
            emit CampaignRefunded(refunds[i].campaignId, epoch, refunds[i].amount);
        }
    }

    // ---------------------------------------------------------------- claims

    /// The exact bytes a viewer signs (ML-DSA-87) to cash out `amount`.
    /// The recipient is always the viewer.
    function claimMessage(address viewer, uint256 amount, uint64 nonce) public view returns (bytes memory) {
        return abi.encodePacked(CLAIM_TAG, block.chainid, address(this), viewer, viewer, amount, nonce);
    }

    /// Pay out unlocked earnings in one go. Authorised by the viewer's ML-DSA-87
    /// signature (read from the chain's key registry, proof of possession
    /// required), so a stolen classical key is not enough. Usually submitted by
    /// the relayer, who pays the gas; the money goes to the viewer.
    function claim(address viewer, uint128 amount, bytes calldata viewerSig) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        Viewer storage v = _viewers[viewer];
        _process(viewer, v);
        if (amount > v.unlocked) revert ClaimOverUnlocked(amount, v.unlocked);
        bytes memory pubkey = QorePrecompiles.provenKey(viewer);
        uint64 n = v.nonce;
        if (!QorePrecompiles.verify(pubkey, viewerSig, claimMessage(viewer, amount, n))) revert BadViewerSignature();
        v.nonce = n + 1; // before the transfer: a signature works once
        v.unlocked -= amount;
        v.lifetimeClaimed += amount;
        emit Claimed(viewer, amount, n, msg.sender);
        _send(viewer, amount);
    }

    /// Move a viewer's matured credits (and a released bond) into `unlocked`.
    function poke(address viewer) external {
        _process(viewer, _viewers[viewer]);
    }

    function _process(address who, Viewer storage v) internal {
        if (v.flagged) return;
        Pending[] storage q = _pending[who];
        uint256 h = v.head;
        uint256 end = q.length;
        uint256 limit = h + MAX_PROCESS;
        if (end > limit) end = limit;
        while (h < end) {
            Pending memory e = q[h];
            BatchStatus s = batches[e.epoch].status;
            if (s == BatchStatus.Reversed) {
                v.pendingTotal -= e.amount;
                // After the bond was released bondCommitted is 0 and no longer tracked.
                if (!v.bondReleased) v.bondCommitted -= e.bondPart;
            } else {
                // A challenged batch freezes its credits until the challenge is resolved.
                if (s == BatchStatus.Challenged || e.unlockAt > block.timestamp) break;
                v.pendingTotal -= e.amount;
                if (v.bondReleased) {
                    v.unlocked += e.amount;
                } else {
                    v.bond += e.bondPart;
                    v.unlocked += e.amount - e.bondPart;
                }
            }
            delete q[h];
            ++h;
        }
        v.head = uint32(h);
        // The bond is refunded once the account has been in good standing long enough.
        if (!v.bondReleased && v.bondSince != 0 && block.timestamp >= uint256(v.bondSince) + params.bondReleaseDelay) {
            v.bondReleased = true;
            uint128 b = v.bond;
            v.bond = 0;
            v.bondCommitted = 0;
            v.unlocked += b;
            if (b != 0) emit BondReleased(who, b);
        }
    }

    // ------------------------------------------------------------ challenges

    /// An advertiser whose campaign was debited in batch `epoch` can challenge it
    /// during the holding period, staking `challengeBond`. The batch's credits are
    /// frozen until the arbiter resolves it.
    function challengeBatch(uint64 epoch, uint256 campaignId, bytes32 reasonHash, Debit[] calldata debits)
        external
        payable
    {
        _ownCampaign(campaignId);
        BatchInfo storage b = batches[epoch];
        if (b.status != BatchStatus.Posted) revert NotChallengeable(epoch);
        // Strictly before the deadline: credits unlock AT the deadline, so a challenge
        // always lands while all of the batch's credits are still pending.
        if (block.timestamp >= b.challengeDeadline) revert ChallengeWindowClosed(epoch);
        if (msg.value != params.challengeBond) revert WrongChallengeBond(params.challengeBond);
        if (keccak256(abi.encode(debits)) != b.debitsHash) revert DebitsMismatch();
        bool debited;
        for (uint256 i; i < debits.length; ++i) {
            if (debits[i].campaignId == campaignId) debited = true;
        }
        if (!debited) revert NotChallengeable(epoch);
        b.status = BatchStatus.Challenged;
        b.challenger = msg.sender;
        b.challengedCampaign = campaignId;
        emit BatchChallenged(epoch, campaignId, msg.sender, reasonHash);
    }

    /// Arbiter (owner; roadmap: a 2-of-3 committee) resolves a challenge.
    /// Upheld: every debit of the batch returns to its campaign, the batch's
    /// credits are voided and its fee is cancelled; the challenger gets the bond
    /// back. Rejected: credits unlock as normal and the bond goes to the treasury.
    function resolveChallenge(uint64 epoch, bool upheld, Debit[] calldata debits) external onlyOwner nonReentrant {
        BatchInfo storage b = batches[epoch];
        if (b.status != BatchStatus.Challenged) revert NotChallenged(epoch);
        uint128 bond = params.challengeBond;
        address challenger = b.challenger;
        if (upheld) {
            if (keccak256(abi.encode(debits)) != b.debitsHash) revert DebitsMismatch();
            // Recoverable = the batch's credits still pending (voided now) + its fee
            // (never released while challenged) = debits - credits already slashed
            // (those were refunded to advertisers when the accounts were flagged).
            uint256 total = b.totalDebits;
            uint256 recoverable = total - b.slashedOut;
            uint256 paid;
            for (uint256 i; i < debits.length; ++i) {
                Campaign storage c = _campaigns[debits[i].campaignId];
                uint128 back = total == 0 ? 0 : uint128((uint256(debits[i].amount) * recoverable) / total);
                c.escrow += back;
                c.spent -= back;
                c.verifiedViews -= debits[i].views;
                paid += back;
            }
            treasuryFree += uint128(recoverable - paid); // rounding dust
            b.status = BatchStatus.Reversed;
            b.treasuryClaimed = true; // the fee is cancelled
            emit ChallengeResolved(epoch, true);
            if (bond != 0) _send(challenger, bond);
        } else {
            b.status = BatchStatus.Posted;
            treasuryFree += bond;
            emit ChallengeResolved(epoch, false);
        }
    }

    // -------------------------------------------------------------- treasury

    /// Release the fee of batches whose challenge window has closed.
    function releaseFees(uint64[] calldata epochs) external {
        for (uint256 i; i < epochs.length; ++i) {
            BatchInfo storage b = batches[epochs[i]];
            if (b.status != BatchStatus.Posted || block.timestamp <= b.challengeDeadline || b.treasuryClaimed) {
                revert NotFinal(epochs[i]);
            }
            b.treasuryClaimed = true;
            treasuryFree += b.treasuryPart;
        }
    }

    function withdrawTreasury() external nonReentrant {
        uint128 amount = treasuryFree;
        if (amount == 0) revert ZeroAmount();
        treasuryFree = 0;
        emit TreasuryWithdrawn(treasury, amount);
        _send(treasury, amount);
    }

    // -------------------------------------------------- cross-VM (stretch)

    /// Write "veilads epoch <n> root 0x…" into the governance-approved
    /// `qday-receipts` Native contract through the bridge precompile. The note is
    /// part of this EVM transaction: if either side fails, both are undone.
    function _anchor(uint64 epoch, bytes32 root) internal {
        string memory note = string.concat("veilads epoch ", _utoa(epoch), " root 0x", _hex(root));
        bytes memory n = bytes(note);
        if (n.length == 0 || n.length > 140) revert BadNote();
        for (uint256 i; i < n.length; ++i) {
            bytes1 ch = n[i];
            if (ch < 0x20 || ch > 0x7e || ch == '"' || ch == "\\") revert BadNote();
        }
        bytes memory payload = bytes(string.concat('{"record":{"note":"', note, '"}}'));
        (bool ok, bytes memory ret) = QorePrecompiles.CROSS_VM_BRIDGE.call(
            abi.encodeWithSignature("executeCrossVMCall(uint8,string,bytes)", uint8(1), anchorContract, payload)
        );
        if (!ok) revert BridgeCallFailed(ret);
        if (ret.length == 0) revert BridgeNotActive();
        emit EpochAnchored(epoch, note);
    }

    function _utoa(uint256 v) internal pure returns (string memory) {
        if (v == 0) return "0";
        uint256 len;
        for (uint256 t = v; t != 0; t /= 10) ++len;
        bytes memory s = new bytes(len);
        for (; v != 0; v /= 10) s[--len] = bytes1(uint8(48 + (v % 10)));
        return string(s);
    }

    function _hex(bytes32 b) internal pure returns (string memory) {
        bytes memory alphabet = "0123456789abcdef";
        bytes memory s = new bytes(64);
        for (uint256 i; i < 32; ++i) {
            s[2 * i] = alphabet[uint8(b[i]) >> 4];
            s[2 * i + 1] = alphabet[uint8(b[i]) & 0x0f];
        }
        return string(s);
    }

    // ----------------------------------------------------------------- views

    function campaign(uint256 id) external view returns (Campaign memory) {
        return _campaigns[id];
    }

    function batchInfo(uint64 epoch) external view returns (BatchInfo memory) {
        return batches[epoch];
    }

    function viewerInfo(address who) external view returns (Viewer memory) {
        return _viewers[who];
    }

    function pendingEntries(address who) external view returns (Pending[] memory out) {
        Pending[] storage q = _pending[who];
        uint256 h = _viewers[who].head;
        out = new Pending[](q.length - h);
        for (uint256 i; i < out.length; ++i) out[i] = q[h + i];
    }

    /// What a viewer would see after `poke`: claimable now, still pending, bond,
    /// and when the next credit unlocks (0 if none).
    function balances(address who)
        external
        view
        returns (uint256 claimable, uint256 pending, uint256 bond, uint256 nextUnlockAt, uint64 nonce, bool flagged)
    {
        Viewer storage v = _viewers[who];
        flagged = v.flagged;
        nonce = v.nonce;
        if (flagged) return (v.unlocked, 0, 0, 0, nonce, true);
        claimable = v.unlocked;
        pending = v.pendingTotal;
        bond = v.bond;
        Pending[] storage q = _pending[who];
        bool frozen;
        for (uint256 i = v.head; i < q.length; ++i) {
            Pending memory e = q[i];
            BatchStatus s = batches[e.epoch].status;
            if (s == BatchStatus.Reversed) {
                pending -= e.amount;
                continue;
            }
            if (frozen || s == BatchStatus.Challenged || e.unlockAt > block.timestamp) {
                frozen = true;
                if (nextUnlockAt == 0 && s != BatchStatus.Challenged) nextUnlockAt = e.unlockAt;
                continue;
            }
            pending -= e.amount;
            if (v.bondReleased) {
                claimable += e.amount;
            } else {
                bond += e.bondPart;
                claimable += e.amount - e.bondPart;
            }
        }
        if (!v.bondReleased && v.bondSince != 0 && block.timestamp >= uint256(v.bondSince) + params.bondReleaseDelay) {
            claimable += bond;
            bond = 0;
        }
    }

    // ------------------------------------------------------------- internals

    function _campaign(uint256 id) internal view returns (Campaign storage c) {
        c = _campaigns[id];
        if (c.advertiser == address(0)) revert UnknownCampaign(id);
    }

    function _ownCampaign(uint256 id) internal view returns (Campaign storage c) {
        c = _campaign(id);
        if (c.advertiser != msg.sender) revert NotAdvertiser();
    }

    function _send(address to, uint256 amount) internal {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}
