// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts-upgradeable/token/ERC20/ERC20Upgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";

/**
 * @title MyToken
 * @dev Mintable & Burnable ERC20 Token (UUPS compatible)
 */
contract MyToken is Initializable, ERC20Upgradeable, OwnableUpgradeable {
    /// @dev Lives in the implementation's code, so every proxy of one implementation has the
    ///      same decimals. Each chain deploys its own implementation with the decimals the
    ///      bridge uses for that chain (6 on Tempo).
    /// @custom:oz-upgrades-unsafe-allow state-variable-immutable
    uint8 private immutable _decimals;

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor(uint8 decimals_) {
        _decimals = decimals_;
        _disableInitializers();
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function initialize(
        string memory name_,
        string memory symbol_,
        address _walletAddress
    ) external initializer {
        __ERC20_init(name_, symbol_);
        __Ownable_init(_walletAddress);
    }

    uint256[50] private __gap;

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external onlyOwner {
        _burn(from, amount);
    }

    function version() public pure returns (string memory) {
        return "1.1.0";
    }
}
