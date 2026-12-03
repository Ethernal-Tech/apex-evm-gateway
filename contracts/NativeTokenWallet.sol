// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IGatewayStructs} from "./interfaces/IGatewayStructs.sol";
import {INativeTokenWallet} from "./interfaces/INativeTokenWallet.sol";
import {MyToken} from "./tokens/MyToken.sol";
import {NativeTokenPredicate} from "./NativeTokenPredicate.sol";
import {Utils} from "./Utils.sol";

/**
 * @title NativeTokenWallet
 * @notice A wallet contract to manage native token deposits and interactions.
 * @dev Supports upgradeability using OpenZeppelin's UUPS module and adheres to IGatewayStructs and INativeTokenWallet interfaces.
 */
contract NativeTokenWallet is
    Initializable,
    OwnableUpgradeable,
    UUPSUpgradeable,
    Utils,
    IGatewayStructs,
    INativeTokenWallet
{
    using SafeERC20 for IERC20;

    address public predicateAddress;

    /// mapping tokenId to TokenInfo struct
    mapping(uint16 => TokenInfo) private tokenInfo;

    /// @notice ERC20 token used as the chain currency (fees, currency transfers, relayer fee).
    address public currencyToken;

    // When adding new variables use one slot from the gap (decrease the gap array size)
    // Double check when setting structs or arrays
    uint256[49] private __gap;

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    /// @param _currencyToken ERC20 token used as the chain currency. The chain has no usable
    ///        native coin, so currency payouts are token transfers from this wallet.
    function initialize(address _currencyToken) public initializer {
        __Ownable_init(msg.sender);
        __UUPSUpgradeable_init();
        if (!_isContract(_currencyToken))
            revert NotContractAddress(_currencyToken);
        currencyToken = _currencyToken;
    }

    function _authorizeUpgrade(
        address newImplementation
    ) internal override onlyOwner {}

    function setDependencies(address _predicateAddress) external onlyOwner {
        if (!_isContract(_predicateAddress))
            revert NotContractAddress(_predicateAddress);
        predicateAddress = _predicateAddress;
    }

    /**
     * @notice Deposits an amount of tokens to a specific account.
     * @param _account The address of the account to deposit tokens to.
     * @param _amount The amount of tokens to deposit.
     * @param _tokenId The token ID; ignored for the currency.
     * @param isCurrencyToken True to pay out the currency token.
     * @dev Can only be called by the predicate contract. Reverts if the transfer fails.
     */
    function deposit(
        address _account,
        uint256 _amount,
        uint16 _tokenId,
        bool isCurrencyToken
    ) external onlyPredicate {
        if (isCurrencyToken) {
            IERC20(currencyToken).safeTransfer(_account, _amount);
            return;
        }

        TokenInfo storage _token = tokenInfo[_tokenId];
        if (_token.addr == address(0)) {
            revert TokenNotRegistered(_tokenId);
        } else if (_token.isLockUnlock) {
            IERC20 token = IERC20(_token.addr);
            token.safeTransfer(_account, _amount);
        } else {
            MyToken token = MyToken(_token.addr);
            token.mint(_account, _amount);
        }
    }

    /// @notice Processes withdrawals of tokens to one or more receivers based on the token type.
    /// @dev
    /// - If the token is a registered Lock/Unlock token, tokens are transferred directly to each receiver.
    /// - If the token is a native bridged token (non-Lock/Unlock), the tokens are burned from the sender’s balance.
    /// - This function can only be called by the predicate contract authorized to manage withdrawals.
    /// @param _receiver ReceiverWithdraw struct containing receiver details.
    /// @custom:modifier onlyPredicate Restricts the call to the authorized predicate contract.
    /// @custom:reverts None Explicitly, but will revert if token transfer or burn fails.
    /// @custom:security Consider verifying receiver addresses before transfer to avoid accidental burns or misdirected transfers.
    function withdraw(
        address _sender,
        ReceiverWithdraw calldata _receiver
    ) external override onlyPredicate {
        uint16 _tokenId = _receiver.tokenId;
        TokenInfo storage _token = tokenInfo[_tokenId];
        if (_token.addr == address(0)) {
            revert TokenNotRegistered(_tokenId);
        }
                
        if (_token.isLockUnlock) {
            IERC20 token = IERC20(_token.addr);
            token.safeTransferFrom(_sender, address(this), _receiver.amount);
        } else {
            MyToken token = MyToken(_token.addr);
            token.burn(_sender, _receiver.amount);
        }
    }

    function setTokenInfo(
        uint16 tokenId,
        address addr,
        bool isLockUnlock
    ) external onlyPredicate {
        tokenInfo[tokenId] = TokenInfo(addr, isLockUnlock);
    }

    function getTokenInfo(
        uint16 tokenId
    ) external view returns (TokenInfo memory) {
        return tokenInfo[tokenId];
    }

    function version() public pure returns (string memory) {
        return "1.1.0";
    }

    modifier onlyPredicate() {
        if (msg.sender != predicateAddress) revert NotPredicate();
        _;
    }
}
