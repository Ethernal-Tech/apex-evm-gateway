// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IGatewayStructs} from "./interfaces/IGatewayStructs.sol";
import {INativeTokenWallet} from "./interfaces/INativeTokenWallet.sol";
import {IAddressRegistry, ITIP20, ITIP403Registry} from "./interfaces/ITempo.sol";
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

    // Tempo protocol addresses
    address internal constant TIP403_REGISTRY =
        0x403c000000000000000000000000000000000000;
    address internal constant ADDRESS_REGISTRY =
        0xfDC0000000000000000000000000000000000000;
    /// @dev First 12 bytes shared by all TIP-20 token addresses
    uint96 internal constant TIP20_ADDRESS_PREFIX = 0x20c000000000000000000000;
    /// @dev Every Tempo precompile (TIP-20 tokens, registries, FeeManager, ReceivePolicyGuard,
    ///      DEX, ...) has the one-byte code 0xef. No deployed contract can start with 0xef
    ///      (EIP-3541), so this marks exactly the protocol addresses.
    bytes32 internal constant TEMPO_PRECOMPILE_CODEHASH = keccak256(hex"ef");

    address public predicateAddress;

    /// mapping tokenId to TokenInfo struct
    mapping(uint16 => TokenInfo) private tokenInfo;

    /// @notice TIP-20 stablecoin used as the chain currency (OUSD on Tempo). Fees, the relayer
    ///         fee and currency payouts are paid in it.
    address public currencyToken;

    // When adding new variables use one slot from the gap (decrease the gap array size)
    // Double check when setting structs or arrays
    uint256[49] private __gap;

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    /// @param _currencyToken TIP-20 stablecoin used as the chain currency (OUSD on Tempo); fees
    ///        are paid in it. Tempo has no native coin, so currency payouts are transfers of
    ///        this token from this wallet.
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
     * @dev Can only be called by the predicate contract. Reverts with `ReceiverNotAllowed` if
     *      the account could not be credited (see `isReceiverAllowed`), so a batch never leaves
     *      funds unpaid or held; the bridge then refunds the request. Reverts if the transfer fails.
     */
    function deposit(
        address _account,
        uint256 _amount,
        uint16 _tokenId,
        bool isCurrencyToken
    ) external onlyPredicate {
        address token = currencyToken;
        bool minted;
        if (!isCurrencyToken) {
            TokenInfo storage _token = tokenInfo[_tokenId];
            if (_token.addr == address(0)) {
                revert TokenNotRegistered(_tokenId);
            }
            token = _token.addr;
            minted = !_token.isLockUnlock;
        }

        if (!_canReceive(_account, token, minted)) {
            revert ReceiverNotAllowed(_account, _tokenId);
        }

        if (minted) {
            MyToken(token).mint(_account, _amount);
        } else {
            IERC20(token).safeTransfer(_account, _amount);
        }
    }

    /// @notice Reports whether `_receiver` may be credited with the given token, i.e. whether
    ///         `deposit` would accept it (`deposit` reverts with `ReceiverNotAllowed` otherwise).
    /// @dev Checks the receiver only, not the amount: a deposit can still fail for other
    ///      reasons, such as a too low wallet balance or the token's supply cap.
    ///      False for the zero address, this wallet, TIP-20 token addresses, Tempo protocol
    ///      addresses, unregistered virtual addresses and unregistered tokens. For tokens that
    ///      are not TIP-20 (such as tokens created by TokenFactory) also false for any virtual
    ///      address, since only TIP-20 transfers and mints forward to the master address.
    ///      For TIP-20 tokens also false if the token's TIP-403 policy rejects the receiver
    ///      (or this wallet as sender), or if the receiver's receive policy would hold
    ///      the transfer at ReceivePolicyGuard instead of crediting the receiver.
    ///      For every token also false if the TIP-20 currency's policy rejects this wallet
    ///      as sender, since every batch pays the relayer fee in the currency from this wallet.
    /// @param _receiver The receiver to check.
    /// @param _tokenId The token ID; ignored for the currency.
    /// @param _isCurrencyToken True to check the currency token.
    function isReceiverAllowed(
        address _receiver,
        uint16 _tokenId,
        bool _isCurrencyToken
    ) external view returns (bool) {
        if (_isCurrencyToken) {
            return _canReceive(_receiver, currencyToken, false);
        }

        if (!_canSendCurrency()) {
            return false;
        }

        TokenInfo storage _token = tokenInfo[_tokenId];
        if (_token.addr == address(0)) {
            return false;
        }

        return _canReceive(_receiver, _token.addr, !_token.isLockUnlock);
    }

    function _canReceive(
        address _receiver,
        address _token,
        bool _minted
    ) internal view returns (bool) {
        if (
            _receiver == address(0) ||
            _receiver == address(this) ||
            _isTIP20(_receiver) ||
            _receiver.codehash == TEMPO_PRECOMPILE_CODEHASH
        ) {
            return false;
        }

        // An unregistered virtual address makes every transfer to it revert
        (bool resolved, bytes memory result) = ADDRESS_REGISTRY.staticcall(
            abi.encodeCall(IAddressRegistry.resolveRecipient, (_receiver))
        );
        if (!resolved || result.length < 32) {
            return false;
        }
        address effective = abi.decode(result, (address));

        // Other tokens sent to a virtual address stay there instead of reaching its master,
        // and transfer and receive policies exist only for TIP-20 tokens
        if (!_isTIP20(_token)) {
            return effective == _receiver;
        }

        // Policies apply to the master of a virtual address
        ITIP403Registry registry = ITIP403Registry(TIP403_REGISTRY);
        uint64 policyId = ITIP20(_token).transferPolicyId();

        // Not isAuthorized: for compound policies it requires the sender and recipient
        // sub-policies at once and rejects receivers that a transfer would accept
        if (_minted) {
            if (!registry.isAuthorizedMintRecipient(policyId, effective)) {
                return false;
            }
        } else if (
            !registry.isAuthorizedRecipient(policyId, effective) ||
            !registry.isAuthorizedSender(policyId, address(this))
        ) {
            return false;
        }

        (bool authorized, ) = registry.validateReceivePolicy(
            _token,
            address(this),
            effective
        );

        return authorized;
    }

    /// @dev Whether the currency's TIP-403 policy lets this wallet send it, as the relayer fee
    ///      payout of a batch does. A currency that is not TIP-20 has no policy.
    function _canSendCurrency() internal view returns (bool) {
        address _currency = currencyToken;
        if (!_isTIP20(_currency)) {
            return true;
        }

        return
            ITIP403Registry(TIP403_REGISTRY).isAuthorizedSender(
                ITIP20(_currency).transferPolicyId(),
                address(this)
            );
    }

    function _isTIP20(address _account) internal pure returns (bool) {
        return uint96(uint160(_account) >> 64) == TIP20_ADDRESS_PREFIX;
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
