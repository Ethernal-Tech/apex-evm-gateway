// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

// Test-only stand-ins for Tempo precompiles. Tests place their runtime code at the Tempo
// addresses with hardhat_setCode, so they keep all state in mappings that start empty
// (no constructor state).

/// @notice TIP-20 token stand-in: an ERC20 with a settable transfer policy ID.
contract TIP20Mock is ERC20 {
    uint64 public transferPolicyId;

    constructor() ERC20("", "") {}

    function setTransferPolicyId(uint64 _policyId) external {
        transferPolicyId = _policyId;
    }

    function mint(address _to, uint256 _amount) external {
        _mint(_to, _amount);
    }
}

/// @notice TIP-403 registry stand-in. Everything is authorized unless blocked here.
contract TIP403RegistryMock {
    mapping(uint64 => mapping(address => bool)) public blockedSender;
    mapping(uint64 => mapping(address => bool)) public blockedRecipient;
    mapping(uint64 => mapping(address => bool)) public blockedMintRecipient;
    mapping(address => bool) public receivePolicyBlocks;

    function setBlockedSender(uint64 _policyId, address _user, bool _blocked) external {
        blockedSender[_policyId][_user] = _blocked;
    }

    function setBlockedRecipient(uint64 _policyId, address _user, bool _blocked) external {
        blockedRecipient[_policyId][_user] = _blocked;
    }

    function setBlockedMintRecipient(uint64 _policyId, address _user, bool _blocked) external {
        blockedMintRecipient[_policyId][_user] = _blocked;
    }

    function setReceivePolicyBlocks(address _receiver, bool _blocks) external {
        receivePolicyBlocks[_receiver] = _blocks;
    }

    /// @dev Like a compound policy whose sender and recipient sub-policies differ: a check
    ///      that uses isAuthorized instead of the recipient check gets a wrong answer.
    function isAuthorized(uint64, address) external pure returns (bool) {
        return false;
    }

    function isAuthorizedSender(uint64 _policyId, address _user) external view returns (bool) {
        return !blockedSender[_policyId][_user];
    }

    function isAuthorizedRecipient(uint64 _policyId, address _user) external view returns (bool) {
        return !blockedRecipient[_policyId][_user];
    }

    function isAuthorizedMintRecipient(uint64 _policyId, address _user) external view returns (bool) {
        return !blockedMintRecipient[_policyId][_user];
    }

    function validateReceivePolicy(
        address,
        address,
        address _receiver
    ) external view returns (bool authorized, uint8 blockedReason) {
        if (receivePolicyBlocks[_receiver]) {
            return (false, 2);
        }
        return (true, 0);
    }
}

/// @notice Address registry stand-in for virtual addresses.
contract AddressRegistryMock {
    error VirtualAddressUnregistered();

    mapping(address => address) public masterOf;
    mapping(address => bool) public unregisteredVirtual;

    function setMaster(address _virtual, address _master) external {
        masterOf[_virtual] = _master;
    }

    function setUnregisteredVirtual(address _virtual, bool _unregistered) external {
        unregisteredVirtual[_virtual] = _unregistered;
    }

    function resolveRecipient(address _account) external view returns (address) {
        if (unregisteredVirtual[_account]) {
            revert VirtualAddressUnregistered();
        }
        address master = masterOf[_account];
        return master == address(0) ? _account : master;
    }
}
