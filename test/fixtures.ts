import { ethers } from "hardhat";
import { BigNumberish } from "ethers";
import { alwaysTrueBytecode } from "./constants";

/// Decimals of the tokens created by TokenFactory, as on Tempo.
export const TOKEN_DECIMALS = 6;

export const ADDRESS_REGISTRY = "0xfDC0000000000000000000000000000000000000";

export async function deployGatewayFixtures() {
  // Contracts are deployed using the first signer/account by default
  const [
    owner,
    receiver,
    validator1,
    validator2,
    validator3,
    validator4,
    validator5,
    treasury,
  ] = await ethers.getSigners();
  const validators = [
    validator1,
    validator2,
    validator3,
    validator4,
    validator5,
  ];

  const hre = require("hardhat");

  const NativeTokenWallet = await ethers.getContractFactory(
    "NativeTokenWallet",
  );
  const nativeTokenWalletLogic = await NativeTokenWallet.deploy();

  const NativeTokenPredicate = await ethers.getContractFactory(
    "NativeTokenPredicate",
  );
  const nativeTokenPredicateLogic = await NativeTokenPredicate.deploy();

  const Validators = await ethers.getContractFactory("Validators");
  const validatorscLogic = await Validators.deploy();

  const Gateway = await ethers.getContractFactory("Gateway");
  const gatewayLogic = await Gateway.deploy();

  const MyToken = await ethers.getContractFactory("MyToken");
  const myTokenLogic = await MyToken.deploy(TOKEN_DECIMALS);
  await myTokenLogic.waitForDeployment();

  const TokenFactory = await ethers.getContractFactory("TokenFactory");
  const tokenFactoryLogic = await TokenFactory.deploy();
  await tokenFactoryLogic.waitForDeployment();

  // // deployment of contract proxy
  const NativeTokenPredicateProxy = await ethers.getContractFactory(
    "ERC1967Proxy",
  );
  const NativeTokenWalletProxy = await ethers.getContractFactory(
    "ERC1967Proxy",
  );
  const ValidatorscProxy = await ethers.getContractFactory("ERC1967Proxy");
  const GatewayProxy = await ethers.getContractFactory("ERC1967Proxy");
  const MyTokenProxy = await ethers.getContractFactory("ERC1967Proxy");
  const TokenFactoryProxy = await ethers.getContractFactory("ERC1967Proxy");

  const nativeTokenPredicateProxy = await NativeTokenPredicateProxy.deploy(
    nativeTokenPredicateLogic.target,
    NativeTokenPredicate.interface.encodeFunctionData("initialize", []),
  );

  const StablecoinMock = await ethers.getContractFactory("StablecoinMock");
  const currencyToken = await StablecoinMock.deploy();
  await currencyToken.waitForDeployment();

  const nativeTokenWalletProxy = await NativeTokenWalletProxy.deploy(
    nativeTokenWalletLogic.target,
    NativeTokenWallet.interface.encodeFunctionData("initialize", [
      currencyToken.target,
    ]),
  );

  const validatorsAddresses = [
    validator1.address,
    validator2.address,
    validator3.address,
    validator4.address,
    validator5.address,
  ];

  const validatorsProxy = await ValidatorscProxy.deploy(
    validatorscLogic.target,
    Validators.interface.encodeFunctionData("initialize"),
  );

  const gatewayProxy = await GatewayProxy.deploy(
    gatewayLogic.target,
    Gateway.interface.encodeFunctionData("initialize", [100, 50, 50, 50, 1]),
  );

  const myTokenProxy = await MyTokenProxy.deploy(
    myTokenLogic.target,
    MyToken.interface.encodeFunctionData("initialize", [
      "Test Token",
      "TTK",
      nativeTokenWalletProxy.target,
    ]),
  );

  const tokenFactoryProxy = await TokenFactoryProxy.deploy(
    tokenFactoryLogic.target,
    TokenFactory.interface.encodeFunctionData("initialize", [
      gatewayProxy.target,
      myTokenLogic.target,
      nativeTokenWalletProxy.target,
    ]),
  );

  // //casting proxy contracts to contract logic
  const NativeTokenPredicateDeployed = await ethers.getContractFactory(
    "NativeTokenPredicate",
  );
  const nativeTokenPredicate = NativeTokenPredicateDeployed.attach(
    nativeTokenPredicateProxy.target,
  );

  const NativeTokenWalletDeployed = await ethers.getContractFactory(
    "NativeTokenWallet",
  );
  const nativeTokenWallet = NativeTokenWalletDeployed.attach(
    nativeTokenWalletProxy.target,
  );

  const ValidatorsDeployed = await ethers.getContractFactory("Validators");
  const validatorsc = ValidatorsDeployed.attach(validatorsProxy.target);

  const GatewayDeployed = await ethers.getContractFactory("Gateway");
  const gateway = GatewayDeployed.attach(gatewayProxy.target);

  const MyTokenDeployed = await ethers.getContractFactory("MyToken");
  const myToken = MyTokenDeployed.attach(myTokenProxy.target);

  const TokenFactoryDeployed = await ethers.getContractFactory("TokenFactory");
  const tokenFactory = TokenFactoryDeployed.attach(tokenFactoryProxy.target);

  await gateway.setDependencies(
    nativeTokenPredicate.target,
    tokenFactory.target,
    validatorsc.target,
  );

  await nativeTokenPredicate.setDependencies(
    gateway.target,
    nativeTokenWallet.target,
  );

  await nativeTokenWallet.setDependencies(nativeTokenPredicate.target);

  await validatorsc.setDependencies(gateway.target);

  await gateway.setTreasuryAddress(treasury.address);

  const validatorsCardanoData = [
    {
      key: ["0x1", "0x2", "0x3", "0x4"] as [
        BigNumberish,
        BigNumberish,
        BigNumberish,
        BigNumberish,
      ],
    },
    {
      key: ["0x4", "0x2", "0x3", "0x4"] as [
        BigNumberish,
        BigNumberish,
        BigNumberish,
        BigNumberish,
      ],
    },
    {
      key: ["0x5", "0x2", "0x3", "0x4"] as [
        BigNumberish,
        BigNumberish,
        BigNumberish,
        BigNumberish,
      ],
    },
    {
      key: ["0x3", "0x2", "0x3", "0x4"] as [
        BigNumberish,
        BigNumberish,
        BigNumberish,
        BigNumberish,
      ],
    },
    {
      key: ["0x2", "0x2", "0x3", "0x4"] as [
        BigNumberish,
        BigNumberish,
        BigNumberish,
        BigNumberish,
      ],
    },
  ];

  const receiverWithdrawCurrencyToken = [
    {
      receiver: receiver.address,
      amount: 100,
      tokenId: 1,
    },
  ];

  const receiverWithdrawNonCurrencyToken = [
    {
      receiver: receiver.address,
      amount: 100,
      tokenId: 2,
    },
  ];

  const receiverWithdrawMixTokens = [
    {
      receiver: receiver.address,
      amount: 100,
      tokenId: 1,
    },
    {
      receiver: receiver.address,
      amount: 101,
      tokenId: 2,
    },
    {
      receiver: receiver.address,
      amount: 102,
      tokenId: 3,
    },
  ];

  await validatorsc.setValidatorsChainData(validatorsCardanoData);

  await hre.network.provider.send("hardhat_setCode", [
    "0x0000000000000000000000000000000000002060",
    alwaysTrueBytecode,
  ]);

  // NativeTokenWallet resolves every receiver through the Tempo address registry
  const AddressRegistryMock = await ethers.getContractFactory("AddressRegistryMock");
  const addressRegistryLogic = await AddressRegistryMock.deploy();
  await addressRegistryLogic.waitForDeployment();
  await hre.network.provider.send("hardhat_setCode", [
    ADDRESS_REGISTRY,
    await ethers.provider.getCode(addressRegistryLogic.target),
  ]);
  const addressRegistry = AddressRegistryMock.attach(ADDRESS_REGISTRY);

  // funding: the currency is an ERC20 token, so the wallet and the users hold
  // currency tokens and approve the Gateway, which pulls fees and currency amounts
  const currencyFunds = ethers.parseUnits("1000000", 6);
  await currencyToken.mint(nativeTokenWallet.target, currencyFunds);
  await currencyToken.mint(owner.address, currencyFunds);
  await currencyToken.mint(receiver.address, currencyFunds);
  await currencyToken.approve(gateway.target, ethers.MaxUint256);
  await currencyToken
    .connect(receiver)
    .approve(gateway.target, ethers.MaxUint256);

  const gatewayContractAddress = await gateway.getAddress();

  //data encoding
  const blockNumber = await ethers.provider.getBlockNumber();
  const abiCoder = new ethers.AbiCoder();
  const chainId = (await ethers.provider.getNetwork()).chainId;
  const dataCurrencyToken = abiCoder.encode(
    ["tuple(uint64, uint64, uint256, tuple(address, uint256, uint256)[], uint256, address)"],
    [[1, blockNumber + 100, 1, [[receiver.address, 1000, 1]], chainId, gatewayContractAddress]],
  );

  const dataNonCurrencyToken = abiCoder.encode(
    ["tuple(uint64, uint64, uint256, tuple(address, uint256, uint256)[], uint256, address)"],
    [[1, blockNumber + 100, 1, [[receiver.address, 1000, 2]], chainId, gatewayContractAddress]],
  );

  const dataMixTokens = abiCoder.encode(
    ["tuple(uint64, uint64, uint256, tuple(address, uint256, uint256)[], uint256, address)"],
    [
      [
        1,
        blockNumber + 100,
        1,
        [
          [receiver.address, 100, 1],
          [receiver.address, 101, 2],
          [receiver.address, 102, 3],
        ],
        chainId,
        gatewayContractAddress,
      ],
    ],
  );

  const validatorSetChange = {
    batchId: 1n,
    _validatorsSetNumber: 1n,
    _ttl: 9999999999n,
    _validatorsChainData: [{ key: [123n, 456n, 789n, 101112n] }],
    chainId,
    gateway: gatewayContractAddress,
  };

  return {
    hre,
    owner,
    receiver,
    treasury,
    validators,
    addressRegistry,
    gateway,
    currencyToken,
    myToken,
    nativeTokenPredicate,
    nativeTokenWallet,
    tokenFactory,
    validatorsc,
    validatorsCardanoData,
    receiverWithdrawCurrencyToken,
    receiverWithdrawNonCurrencyToken,
    receiverWithdrawMixTokens,
    dataCurrencyToken,
    dataNonCurrencyToken,
    dataMixTokens,
    validatorsAddresses,
    validatorSetChange,
  };
}

export async function impersonateAsContractAndMintFunds(
  contractAddress: string,
) {
  const hre = require("hardhat");
  const address = contractAddress.toLowerCase();
  // impersonate as an contract on specified address
  await hre.network.provider.request({
    method: "hardhat_impersonateAccount",
    params: [address],
  });

  const signer = await ethers.getSigner(address);
  // setting 100000000000000000000 tokens to signer
  await ethers.provider.send("hardhat_setBalance", [
    signer.address,
    "0x56BC75E2D63100000",
  ]);

  return signer;
}
