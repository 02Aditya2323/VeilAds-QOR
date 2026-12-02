// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Stand-ins for the QoreChain precompiles on Foundry's local EVM, which has none.
/// The same code is etched at 0x…0a01 (pqcVerify) and 0x…0a02 (pqcKeyStatus);
/// keys live in the storage of the 0x…0a02 copy. The real precompiles run on
/// qorechain-diana (see scripts/spikes and the e2e script).
///
/// A signature counts as valid here when it equals keccak256("ok", key, message),
/// so tests can sign for any key without ML-DSA-87.
contract MockPqc {
    struct Key {
        bool registered;
        bool proven;
        uint8 algorithmId;
        bytes key;
    }

    mapping(address => Key) internal _keys;

    function setKey(address account, bool registered, bool proven, bytes calldata key) external {
        _keys[account] = Key(registered, proven, registered ? 1 : 0, registered ? key : bytes(""));
    }

    function setAlgorithm(address account, uint8 algorithmId) external {
        _keys[account].algorithmId = algorithmId;
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        Key storage k = _keys[account];
        return (k.registered, k.algorithmId, k.key, k.proven);
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        pure
        returns (bool)
    {
        return keccak256(signature) == keccak256(abi.encodePacked(keccak256(abi.encodePacked("ok", pubkey, message))));
    }
}

/// Stand-in for the CrossVM bridge (0x…0901): records the last call and answers
/// like the real bridge (ABI-encoded `bytes` reply), or fails / answers empty on demand.
contract MockBridge {
    uint8 public lastVm;
    string public lastContract;
    bytes public lastPayload;
    uint256 public calls;
    uint8 public mode; // 0 ok, 1 revert, 2 empty answer

    function setMode(uint8 m) external {
        mode = m;
    }

    function executeCrossVMCall(uint8 targetVM, string calldata targetContract, bytes calldata payload)
        external
        returns (bytes memory)
    {
        if (mode == 1) revert("not allowlisted");
        if (mode == 2) {
            assembly {
                return(0, 0)
            }
        }
        lastVm = targetVM;
        lastContract = targetContract;
        lastPayload = payload;
        calls++;
        return bytes('{"id":1}');
    }
}
