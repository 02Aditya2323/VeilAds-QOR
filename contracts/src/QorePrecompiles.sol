// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title QorePrecompiles
/// @notice Safe wrappers around the QoreChain post-quantum precompiles
///         (active on the qorechain-diana testnet).
///
/// - pqcVerify    0x…0a01  ML-DSA-87 (FIPS 204) signature check, 25,000 gas + 8/byte
/// - pqcKeyStatus 0x…0a02  the ML-DSA-87 key an account registered, 2,500 gas
///
/// A precompile that is not in `active_static_precompiles` answers a call with
/// success and EMPTY data. These helpers therefore use low-level static calls
/// and check the return length before decoding, so an inactive precompile is
/// an error and never a silent "true". No value is ever sent to them.
library QorePrecompiles {
    address internal constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;
    address internal constant PQC_KEY_STATUS = 0x0000000000000000000000000000000000000a02;
    address internal constant CROSS_VM_BRIDGE = 0x0000000000000000000000000000000000000901;

    /// Algorithm id of ML-DSA-87 (named Dilithium5 on chain).
    uint8 internal constant ALG_ML_DSA_87 = 1;

    error PrecompileInactive(address precompile);
    error PqcKeyNotRegistered(address account);
    error PqcKeyNotProven(address account);
    error PqcKeyWrongAlgorithm(address account, uint8 algorithmId);

    /// The account's registered ML-DSA-87 public key. Reverts unless the key is
    /// registered, is ML-DSA-87 and was registered WITH a verified proof of
    /// possession (`registered` alone is not enough: the proof is optional).
    function provenKey(address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) =
            PQC_KEY_STATUS.staticcall(abi.encodeWithSignature("pqcKeyStatus(address)", account));
        // (bool, uint8, bytes, bool): 4 head words + bytes length word = 160 bytes minimum.
        if (!ok || ret.length < 160) revert PrecompileInactive(PQC_KEY_STATUS);
        bool registered;
        uint8 algorithmId;
        bool proven;
        (registered, algorithmId, pubkey, proven) = abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered || pubkey.length == 0) revert PqcKeyNotRegistered(account);
        if (algorithmId != ALG_ML_DSA_87) revert PqcKeyWrongAlgorithm(account, algorithmId);
        if (!proven) revert PqcKeyNotProven(account);
    }

    /// True when `account` holds a registered, proven ML-DSA-87 key. Never reverts
    /// for a missing key, but does revert when the precompile is inactive.
    /// Reads only the head of the answer into scratch memory (the 2,592-byte key
    /// is never copied), so checking many viewers in one batch stays linear in gas.
    function hasProvenKey(address account) internal view returns (bool ok) {
        bool active;
        assembly ("memory-safe") {
            let ptr := mload(0x40)
            mstore(ptr, shl(224, 0x850dfe51)) // pqcKeyStatus(address)
            mstore(add(ptr, 4), account)
            let success := staticcall(gas(), PQC_KEY_STATUS, ptr, 36, 0, 0)
            // (bool registered, uint8 algorithmId, bytes pubkey, bool proven): >= 160 bytes
            if and(success, iszero(lt(returndatasize(), 160))) {
                returndatacopy(ptr, 0, 128)
                let registered := mload(ptr)
                let alg := mload(add(ptr, 32))
                let offset := mload(add(ptr, 64))
                let proven := mload(add(ptr, 96))
                if iszero(gt(add(offset, 32), returndatasize())) {
                    active := 1
                    returndatacopy(ptr, offset, 32)
                    let len := mload(ptr)
                    ok := and(and(eq(registered, 1), eq(proven, 1)), and(eq(alg, ALG_ML_DSA_87), gt(len, 0)))
                }
            }
        }
        if (!active) revert PrecompileInactive(PQC_KEY_STATUS);
    }

    /// ML-DSA-87 verification of `signature` by `pubkey` over the exact `message` bytes.
    function verify(bytes memory pubkey, bytes calldata signature, bytes memory message)
        internal
        view
        returns (bool)
    {
        (bool ok, bytes memory ret) = PQC_VERIFY.staticcall(
            abi.encodeWithSignature("pqcVerify(bytes,bytes,bytes)", pubkey, signature, message)
        );
        if (!ok || ret.length < 32) revert PrecompileInactive(PQC_VERIFY);
        return abi.decode(ret, (bool));
    }
}
