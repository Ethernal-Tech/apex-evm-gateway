// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IValidators} from "../interfaces/IValidators.sol";

/// @notice Test-only validators contract that accepts every signature.
/// @dev Used where BLS signing is not available in the test environment, e.g. on a real
///      Tempo node, which has neither the Blade BLS precompile nor Hardhat's setCode.
contract ValidatorsMock is IValidators {
    ValidatorChainData[] private validatorsChainData;

    function setValidatorsChainData(
        ValidatorChainData[] calldata _validatorsChainData
    ) external {
        delete validatorsChainData;
        for (uint256 i; i < _validatorsChainData.length; i++) {
            validatorsChainData.push(_validatorsChainData[i]);
        }
    }

    function updateValidatorsChainData(bytes calldata) external pure returns (bool) {
        return true;
    }

    function getValidatorsChainData()
        external
        view
        returns (ValidatorChainData[] memory)
    {
        return validatorsChainData;
    }

    function isBlsSignatureValid(
        bytes32,
        bytes calldata,
        uint256
    ) external pure returns (bool) {
        return true;
    }
}
