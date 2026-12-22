// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IGateway} from "./interfaces/IGateway.sol";
import {IGatewayStructs} from "./interfaces/IGatewayStructs.sol";
import {INativeTokenPredicate} from "./interfaces/INativeTokenPredicate.sol";
import {INativeTokenWallet} from "./interfaces/INativeTokenWallet.sol";
import {TokenFactory} from "./tokens/TokenFactory.sol";
import {Utils} from "./Utils.sol";
import {IValidators} from "./Validators.sol";

/// @title Gateway Contract
/// @notice This contract serves as a gateway for managing token deposits, withdrawals, and validator updates.
/// @dev Inherits functionality from OpenZeppelin's Initializable, OwnableUpgradeable, and UUPSUpgradeable.
contract Gateway is
    IGateway,
    Initializable,
    OwnableUpgradeable,
    PausableUpgradeable,
    Utils,
    UUPSUpgradeable
{
    using SafeERC20 for IERC20;

    INativeTokenPredicate public nativeTokenPredicate;
    IValidators public validators;
    TokenFactory public tokenFactory;
    uint256 public minFee;
    uint256 public minBridgingAmount;
    uint256 public minTokenBridgingAmount;
    uint256 public minOperationFee;
    uint16 public currencyTokenId;
    address public treasuryAddress;

    // When adding new variables use one slot from the gap (decrease the gap array size)
    // Double check when setting structs or arrays
    uint256[49] private __gap;

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(
        uint256 _minFee,
        uint256 _minBridgingAmount,
        uint256 _minTokenBridgingAmount,
        uint256 _minOperationFee,
        uint16 _currencyTokenId
    ) public initializer {
        __Ownable_init(msg.sender);
        __Pausable_init();
        __UUPSUpgradeable_init();
        minFee = _minFee;
        minBridgingAmount = _minBridgingAmount;
        minTokenBridgingAmount = _minTokenBridgingAmount;
        minOperationFee = _minOperationFee;
        currencyTokenId = _currencyTokenId;
    }

    function _authorizeUpgrade(
        address newImplementation
    ) internal override onlyOwner {}

    function setDependencies(
        address _nativeTokenPredicateAddress,
        address _tokenFactoryAddress,
        address _validatorsAddress
    ) external onlyOwner {
        if (!_isContract(_nativeTokenPredicateAddress))
            revert NotContractAddress(_nativeTokenPredicateAddress);

        if (!_isContract(_tokenFactoryAddress))
            revert NotContractAddress(_tokenFactoryAddress);

        if (!_isContract(_validatorsAddress))
            revert NotContractAddress(_validatorsAddress);

        nativeTokenPredicate = INativeTokenPredicate(
            _nativeTokenPredicateAddress
        );
        tokenFactory = TokenFactory(_tokenFactoryAddress);
        validators = IValidators(_validatorsAddress);
    }

    function setAdditionalDependenciesAndSync(
        address _treasuryAddress
    ) external onlyOwner {
        if (_treasuryAddress == address(0)) revert InvalidAddress();

        treasuryAddress = _treasuryAddress;

        emit TreasuryAddressUpdated(_treasuryAddress);
    }

    /// @notice Registers a new token, either by deploying a new ERC20 token via the TokenFactory
    ///         or by linking an existing Lock/Unlock smart contract.
    /// @dev
    /// - If `_lockUnlockSCAddress` is the zero address, a new token is created using `tokenFactory`.
    /// - If `_lockUnlockSCAddress` is non-zero, the function validates that it is a contract
    ///   and not already registered as a Lock/Unlock token.
    /// - A new `tokenId` must be provided and must not be already registered.
    /// - Sets the token address in `nativeTokenPredicate` and, if applicable, marks it as a Lock/Unlock token.
    /// - Emits a `TokenRegistered` event with the token’s metadata.
    /// @param _lockUnlockSCAddress Address of an existing Lock/Unlock token contract,
    ///        or `address(0)` if a new token should be created.
    /// @param _tokenId Unique identifier for the token to register.
    /// @param _name Name of the token to be registered or created.
    /// @param _symbol Symbol of the token to be registered or created.
    /// @custom:modifier onlyOwner Only the contract owner can register tokens.
    /// @custom:reverts CurrencyTokenId If `_tokenId` is the currency token ID.
    /// @custom:reverts TokenIdAlreadyRegistered If `_tokenId` has already been registered.
    /// @custom:reverts NotContractAddress If `_lockUnlockSCAddress` is not a valid contract.
    /// @custom:reverts TokenAddressAlreadyRegistered If `_lockUnlockSCAddress` was already registered.
    /// @custom:reverts CurrencyTokenAddress If `_lockUnlockSCAddress` is the currency token.
    /// @custom:emits TokenRegistered Emitted after successful registration of a token.
    function registerToken(
        address _lockUnlockSCAddress,
        uint16 _tokenId,
        string memory _name,
        string memory _symbol
    ) external onlyOwner {
        if (_tokenId == currencyTokenId) {
            revert CurrencyTokenId();
        }

        if (nativeTokenPredicate.getTokenInfo(_tokenId).addr != address(0)) {
            revert TokenIdAlreadyRegistered(_tokenId);
        }

        bool isLockUnlock = _lockUnlockSCAddress != address(0);
        address _contractAddress;
        if (!isLockUnlock) {
            _contractAddress = tokenFactory.createToken(_name, _symbol);
        } else if (!_isContract(_lockUnlockSCAddress)) {
            revert NotContractAddress(_lockUnlockSCAddress);
        } else if (
            _lockUnlockSCAddress ==
            INativeTokenWallet(
                nativeTokenPredicate.getNativeTokenWalletAddress()
            ).currencyToken()
        ) {
            // The currency balance in NativeTokenWallet backs currency payouts only;
            // registering it under another tokenId would mix the two balances.
            revert CurrencyTokenAddress();
        }

        nativeTokenPredicate.setTokenInfo(
            _tokenId,
            isLockUnlock ? _lockUnlockSCAddress : _contractAddress,
            isLockUnlock
        );

        emit TokenRegistered(
            _name,
            _symbol,
            _tokenId,
            (isLockUnlock ? _lockUnlockSCAddress : _contractAddress),
            isLockUnlock
        );
    }

    /// @notice Deposits tokens into the system
    /// @notice Case 1: currency - currency tokens will be transferred from nativeTokenWallet to receivers address
    /// @notice Case 2: LockUnlock - token will be transfered from sender to nativeTokenWallet address
    /// on LockUnlock ERC20 address, even will be emited
    /// @notice Case 3: MintBurn - tokens will be minted and transfered to receivers account
    /// on MintBurn ERC20
    /// @param _signature The BLS signature for validation.
    /// @param _bitmap The bitmap associated with the BLS signature.
    /// @param _data The deposit data in bytes format.
    /// @dev Emits either a `Deposit` or `TTLExpired` event based on success.
    function deposit(
        bytes calldata _signature,
        uint256 _bitmap,
        bytes calldata _data
    ) external whenNotPaused {
        bytes32 _hash = keccak256(_data);
        bool valid = validators.isBlsSignatureValid(_hash, _signature, _bitmap);

        if (!valid) revert InvalidSignature();

        bool success = nativeTokenPredicate.deposit(
            _data,
            msg.sender,
            currencyTokenId
        );

        if (success) {
            emit Deposit(_data);
        } else {
            emit TTLExpired(_data);
        }
    }

    /// @notice Withdraws tokens from the system.
    /// @notice Case 1: currency, currency tokens will be transferred from sender to nativeTokenWallet
    /// @notice Case 2: LockUnlock tokens will be transferred from sender to nativeTokenWallet
    /// @notice Case 3: MintBurn tokens will be removed from sender's address and burnt
    /// on MintBurn ERC20
    /// @param _destinationChainId The ID of the destination chain.
    /// @param _receivers The array of receivers and their withdrawal amounts.
    /// @param _fee The fee for the withdrawal process, paid in the currency token.
    /// @param _operationFee The operation fee for the withdrawal process, paid in the currency token.
    /// @dev The chain has no usable native coin. The sender approves this contract for the
    ///      currency total (fee + currency amounts + operation fee), which is pulled with transferFrom.
    function withdraw(
        uint8 _destinationChainId,
        ReceiverWithdraw[] calldata _receivers,
        uint256 _fee,
        uint256 _operationFee
    ) external whenNotPaused {
        if (_fee < minFee || _operationFee < minOperationFee) {
            revert InsufficientFee(
                _fee < minFee ? minFee : minOperationFee,
                _fee < minFee ? _fee : _operationFee
            );
        }

        uint256 amountSum = _fee;

        for (uint256 i; i < _receivers.length; i++) {
            uint16 _tokenCoinId = _receivers[i].tokenId;
            uint256 _amount = _receivers[i].amount;

            if (_tokenCoinId == currencyTokenId) {
                if (_amount < minBridgingAmount)
                    revert InvalidBridgingAmount(minBridgingAmount, _amount);
                amountSum += _amount;
            } else {
                if (_amount < minTokenBridgingAmount)
                    revert InvalidBridgingAmount(
                        minTokenBridgingAmount,
                        _amount
                    );

                nativeTokenPredicate.withdraw(msg.sender, _receivers[i]);
            }
        }

        address nativeTokenWalletAddress = nativeTokenPredicate
            .getNativeTokenWalletAddress();
        IERC20 currency = IERC20(
            INativeTokenWallet(nativeTokenWalletAddress).currencyToken()
        );

        currency.safeTransferFrom(
            msg.sender,
            nativeTokenWalletAddress,
            amountSum
        );
        currency.safeTransferFrom(msg.sender, treasuryAddress, _operationFee);

        emit Withdraw(
            _destinationChainId,
            msg.sender,
            _receivers,
            _fee,
            _operationFee,
            amountSum
        );
    }

    /// @notice Updates validator chain data.
    /// @param _signature The BLS signature for validation.
    /// @param _bitmap The bitmap associated with the BLS signature.
    /// @param _data The new validator chain data in bytes format.
    /// @dev Restricted to the owner of the contract.
    function updateValidatorsChainData(
        bytes calldata _signature,
        uint256 _bitmap,
        bytes calldata _data
    ) external {
        _validateSignature(_signature, _bitmap, _data);

        bool success = validators.updateValidatorsChainData(_data);
        if (success) {
            emit ValidatorSetUpdatedGW(_data);
        }
    }

    /// @notice Sets the minimal amounts for fee and bridging.
    /// @param _minFee The minimal fee amount to set
    /// @param _minBridgingAmount The minimal bridging amount to set
    /// @param _minOperationFee The minimal operation fee to set
    /// @dev Restricted to the owner of the contract.
    function setMinAmounts(
        uint256 _minFee,
        uint256 _minBridgingAmount,
        uint256 _minTokenBridgingAmount,
        uint256 _minOperationFee
    ) external onlyOwner {
        minFee = _minFee;
        minBridgingAmount = _minBridgingAmount;
        minTokenBridgingAmount = _minTokenBridgingAmount;
        minOperationFee = _minOperationFee;

        emit MinAmountsUpdated(
            _minFee,
            _minBridgingAmount,
            _minTokenBridgingAmount,
            _minOperationFee
        );
    }

    function setTreasuryAddress(
        address _treasuryAddress
    ) external onlyOwner {
        if (_treasuryAddress == address(0)) revert InvalidAddress();
        
        treasuryAddress = _treasuryAddress;

        emit TreasuryAddressUpdated(_treasuryAddress);
    }

    function getTokenAddress(uint16 _tokenId) external view returns (address) {
        return nativeTokenPredicate.getTokenInfo(_tokenId).addr;
    }

    /// @notice Reports whether `_receiver` may receive `_tokenId` through this Gateway now.
    /// @dev False while paused, and whenever `deposit` would revert with `ReceiverNotAllowed`
    ///      (see `NativeTokenWallet.isReceiverAllowed`). It checks the receiver, not the amount.
    ///      The bridge oracles call it before accepting a request to this chain and refund the
    ///      request when it returns false.
    /// @param _tokenId The token ID; the currency token ID checks the currency.
    /// @param _receiver The receiver to check.
    function isReceiverAllowed(
        uint16 _tokenId,
        address _receiver
    ) external view returns (bool) {
        if (paused()) {
            return false;
        }

        return
            INativeTokenWallet(
                nativeTokenPredicate.getNativeTokenWalletAddress()
            ).isReceiverAllowed(_receiver, _tokenId, _tokenId == currencyTokenId);
    }

    /// @notice Address of the TIP-20 stablecoin used as the chain currency (OUSD on Tempo).
    /// @dev Stored in NativeTokenWallet, which holds and pays out the currency.
    function currencyToken() external view returns (address) {
        return
            INativeTokenWallet(
                nativeTokenPredicate.getNativeTokenWalletAddress()
            ).currencyToken();
    }

    /// @notice Stops bridging through this Gateway (kill switch): `withdraw` and `deposit` revert.
    /// @dev `fund` stays available. A signed batch that could not be deposited while paused
    ///      can still be deposited after `unpause` if its TTL has not expired; once the TTL
    ///      expires, the bridge treats the batch as failed and refunds its requests.
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Resumes bridging through this Gateway.
    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Adds currency liquidity to the bridge. Allowed while paused.
    /// @dev Pulls `_amount` of the currency token from the sender into NativeTokenWallet.
    ///      The sender must approve this contract first. The oracle turns the
    ///      `FundsDeposited` event into a hot wallet increment.
    /// @param _amount Amount of the currency token to add.
    function fund(uint256 _amount) external {
        address nativeTokenWalletAddress = nativeTokenPredicate
            .getNativeTokenWalletAddress();

        IERC20(INativeTokenWallet(nativeTokenWalletAddress).currencyToken())
            .safeTransferFrom(msg.sender, nativeTokenWalletAddress, _amount);

        emit FundsDeposited(msg.sender, _amount);
    }

    /// @notice Validates the BLS signature.

    function _validateSignature(
        bytes calldata _signature,
        uint256 _bitmap,
        bytes calldata _data
    ) internal view {
        bytes32 _hash = keccak256(_data);
        bool valid = validators.isBlsSignatureValid(_hash, _signature, _bitmap);

        if (!valid) revert InvalidSignature();
    }

    function version() public pure returns (string memory) {
        return "1.1.0";
    }

    modifier onlyPredicate() {
        if (msg.sender != address(nativeTokenPredicate)) revert NotPredicate();
        _;
    }
}
