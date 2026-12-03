// SPDX-License-Identifier: MIT
// OpenZeppelin Contracts (last updated v4.8.0) (token/ERC20/ERC20.sol)

pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {IGatewayStructs} from "./IGatewayStructs.sol";

/**
 * @dev Interface of INativeERC20
 */
interface INativeTokenWallet is IGatewayStructs {
    /**
     * @notice Deposits an amount of tokens to a particular address
     * @dev Can only be called by the predicate or owner address
     * @param account Account of the user to mint the tokens to
     * @param amount Amount of tokens to mint to the account
     * Reverts if the transfer fails.
     */
    function deposit(
        address account,
        uint256 amount,
        uint16 tokenId,
        bool isCurrencyToken
    ) external;

    function withdraw(
        address sender,
        ReceiverWithdraw calldata _receiver
    ) external;

    function setTokenInfo(
        uint16 tokenId,
        address addr,
        bool isLockUnlock
    ) external;

    function getTokenInfo(
        uint16 tokenId
    ) external view returns (TokenInfo memory);

    function currencyToken() external view returns (address);

    function isReceiverAllowed(
        address receiver,
        uint16 tokenId,
        bool isCurrencyToken
    ) external view returns (bool);
}
