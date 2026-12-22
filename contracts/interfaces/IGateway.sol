// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IGatewayStructs} from "./IGatewayStructs.sol";

interface IGateway is IGatewayStructs {
    function deposit(
        bytes calldata _signature,
        uint256 _bitmap,
        bytes calldata _data
    ) external;

    function withdraw(
        uint8 _destinationChainId,
        ReceiverWithdraw[] calldata _receivers,
        uint256 _fee,
        uint256 _operationFee
    ) external;

    function fund(uint256 _amount) external;

    function pause() external;

    function unpause() external;

    function currencyToken() external view returns (address);

    function isReceiverAllowed(
        uint16 tokenId,
        address receiver
    ) external view returns (bool);

    function updateValidatorsChainData(
        bytes calldata _signature,
        uint256 _bitmap,
        bytes calldata _data
    ) external;

    function registerToken(
        address lockUnlockSCAddress,
        uint16 tokenId,
        string memory name,
        string memory symbol
    ) external;
}
