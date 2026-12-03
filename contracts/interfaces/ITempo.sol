// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Tempo TIP-20 token functions used by the bridge (TIP-20 is ERC20 compatible).
interface ITIP20 {
    function transferPolicyId() external view returns (uint64);
}

/// @notice Tempo TIP-403 transfer policy registry.
interface ITIP403Registry {
    function isAuthorizedSender(
        uint64 policyId,
        address user
    ) external view returns (bool);

    function isAuthorizedRecipient(
        uint64 policyId,
        address user
    ) external view returns (bool);

    function isAuthorizedMintRecipient(
        uint64 policyId,
        address user
    ) external view returns (bool);

    /// @return authorized False if the receiver's receive policy would hold the transfer.
    /// @return blockedReason 0 none, 1 token filter, 2 receive policy.
    function validateReceivePolicy(
        address token,
        address sender,
        address receiver
    ) external view returns (bool authorized, uint8 blockedReason);
}

/// @notice Tempo address registry: resolves virtual addresses to their master address.
interface IAddressRegistry {
    /// @dev Returns `account` unchanged for a normal address and the master for a registered
    ///      virtual address; reverts for an unregistered virtual address.
    function resolveRecipient(address account) external view returns (address);
}
