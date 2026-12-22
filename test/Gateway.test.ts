import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { deployGatewayFixtures } from "./fixtures";

describe("Gateway Contract", function () {
  it("SetDependencies should fail if Gateway or NetiveToken are Zero Address", async () => {
    await expect(
      gateway
        .connect(owner)
        .setDependencies(
          ethers.ZeroAddress,
          tokenFactory.target,
          validatorsc.target
        )
    )
      .to.to.be.revertedWithCustomError(gateway, "NotContractAddress")
      .withArgs(ethers.ZeroAddress);
  });

  it("SetDependencies should fail if not called by owner", async () => {
    await expect(
      gateway
        .connect(receiver)
        .setDependencies(
          nativeTokenPredicate.target,
          tokenFactory.target,
          validatorsc.target
        )
    ).to.be.revertedWithCustomError(gateway, "OwnableUnauthorizedAccount");
  });

  it("SetDependencies and validate initialization", async () => {
    await expect(
      gateway
        .connect(owner)
        .setDependencies(
          nativeTokenPredicate.target,
          tokenFactory.target,
          validatorsc.target
        )
    ).to.not.be.reverted;

    expect(await gateway.nativeTokenPredicate()).to.equal(
      nativeTokenPredicate.target
    );
    expect(await gateway.validators()).to.equal(validatorsc.target);
  });

  it("Deposit success", async () => {
    const depositTx = await gateway.deposit(
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      dataCurrencyToken
    );
    const depositReceipt = await depositTx.wait();
    const depositEvent = depositReceipt.logs.find(
      (log: any) => log.fragment && log.fragment.name === "Deposit"
    );

    expect(depositEvent?.args?.data).to.equal(dataCurrencyToken);
  });

  it("Deposit should pay receivers and the relayer fee in the currency token", async () => {
    const nativeTokenWalletAddress = await nativeTokenWallet.getAddress();
    const walletBefore = await currencyToken.balanceOf(nativeTokenWalletAddress);
    const receiverBefore = await currencyToken.balanceOf(receiver.address);
    const relayerBefore = await currencyToken.balanceOf(owner.address);

    // dataCurrencyToken pays 1000 to the receiver and a relayer fee of 1
    await gateway.deposit(
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      dataCurrencyToken
    );

    expect(await currencyToken.balanceOf(receiver.address)).to.equal(
      receiverBefore + 1000n
    );
    expect(await currencyToken.balanceOf(owner.address)).to.equal(
      relayerBefore + 1n
    );
    expect(await currencyToken.balanceOf(nativeTokenWalletAddress)).to.equal(
      walletBefore - 1001n
    );
  });

  it("Deposit should revert if the currency token is paused", async () => {
    await currencyToken.pause();

    await expect(
      gateway.deposit(
        "0x7465737400000000000000000000000000000000000000000000000000000000",
        "0x7465737400000000000000000000000000000000000000000000000000000000",
        dataCurrencyToken
      )
    ).to.be.revertedWithCustomError(currencyToken, "EnforcedPause");
  });

  it("Withdraw sucess", async () => {
    const nativeTokenWalletAddress = await nativeTokenWallet.getAddress();
    const treasuryAddress = await gateway.treasuryAddress();

    await gateway.deposit(
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      dataCurrencyToken
    );

    const nativeTokenWalletBefore = await currencyToken.balanceOf(
      nativeTokenWalletAddress
    );
    const treasuryAddressBefore = await currencyToken.balanceOf(
      treasuryAddress
    );

    const withdrawTx = await gateway
      .connect(receiver)
      .withdraw(1, receiverWithdrawCurrencyToken, 100, 50);
    const withdrawReceipt = await withdrawTx.wait();
    const withdrawEvent = withdrawReceipt.logs.find(
      (log: any) => log.fragment && log.fragment.name === "Withdraw"
    );

    const nativeTokenWalletAfter = await currencyToken.balanceOf(
      nativeTokenWalletAddress
    );
    const treasuryAddressAfter = await currencyToken.balanceOf(
      treasuryAddress
    );

    expect(nativeTokenWalletAfter).to.equal(
      nativeTokenWalletBefore + BigInt(200)
    );
    expect(treasuryAddressAfter).to.equal(
      treasuryAddressBefore + BigInt(50)
    );

    expect(withdrawEvent?.args?.destinationChainId).to.equal(1);
    expect(withdrawEvent?.args?.sender).to.equal(receiver);
    expect(withdrawEvent?.args?.receivers[0].receiver).to.equal(
      receiver.address
    );
    expect(withdrawEvent?.args?.receivers[0].amount).to.equal(100);
    expect(withdrawEvent?.args?.fee).to.equal(100);
    expect(withdrawEvent?.args?.operationFee).to.equal(50);
    expect(withdrawEvent?.args?.value).to.equal(200);
  });

  it("Withdraw should fail if the currency allowance is too low", async () => {
    await gateway.deposit(
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      dataCurrencyToken
    );

    // withdraw pulls fee + currency amount (200) and the operation fee (50)
    await currencyToken.connect(receiver).approve(gateway.target, 249);

    await expect(
      gateway
        .connect(receiver)
        .withdraw(1, receiverWithdrawCurrencyToken, 100, 50)
    ).to.be.revertedWithCustomError(currencyToken, "ERC20InsufficientAllowance");
  });

  it("Withdraw should fail if the currency balance is too low", async () => {
    const balance = await currencyToken.balanceOf(receiver.address);
    await currencyToken.connect(receiver).transfer(owner.address, balance);

    await expect(
      gateway
        .connect(receiver)
        .withdraw(1, receiverWithdrawCurrencyToken, 100, 50)
    ).to.be.revertedWithCustomError(currencyToken, "ERC20InsufficientBalance");
  });

  it("Withdraw should fail if the currency token is paused", async () => {
    await currencyToken.pause();

    await expect(
      gateway
        .connect(receiver)
        .withdraw(1, receiverWithdrawCurrencyToken, 100, 50)
    ).to.be.revertedWithCustomError(currencyToken, "EnforcedPause");
  });

  it("Set feeAmount should fail if not called by owner", async () => {
    await expect(
      gateway.connect(receiver).setMinAmounts(200, 100, 50, 50)
    ).to.to.be.revertedWithCustomError(gateway, "OwnableUnauthorizedAccount");
  });

  it("Set feeAmount should succeed if called by owner", async () => {
    expect(await gateway.minFee()).to.equal(100);
    expect(await gateway.minBridgingAmount()).to.equal(50);
    expect(await gateway.minTokenBridgingAmount()).to.equal(50);
    expect(await gateway.minOperationFee()).to.equal(50);
    await gateway.connect(owner).setMinAmounts(200, 200, 20, 20);
    expect(await gateway.minFee()).to.equal(200);
    expect(await gateway.minBridgingAmount()).to.equal(200);
    expect(await gateway.minTokenBridgingAmount()).to.equal(20);
    expect(await gateway.minOperationFee()).to.equal(20);
  });

  it("Set treasury address should fail if not called by owner", async () => {
    await expect(
      gateway.connect(receiver).setTreasuryAddress("0xcCB2dDA531690E0eacf03338116Ea214c6379cD4")
    ).to.to.be.revertedWithCustomError(gateway, "OwnableUnauthorizedAccount");
  });

  it("Set treasury address should succeed if called by owner", async () => {
    expect(await gateway.treasuryAddress()).to.equal(treasury.address);
    await gateway.connect(owner).setTreasuryAddress("0xcCB2dDA531690E0eacf03338116Ea214c6379cD4");
    expect(await gateway.treasuryAddress()).to.equal("0xcCB2dDA531690E0eacf03338116Ea214c6379cD4");
  });

  it("Withdraw should fail if briding amount is less then minBridgingAmount", async () => {
    await gateway.deposit(
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      dataCurrencyToken
    );


    const receiverWithdrawCurrencyTokenInvalidAmount = structuredClone(
      receiverWithdrawCurrencyToken
    );
    receiverWithdrawCurrencyTokenInvalidAmount[0].amount = 1;

    await expect(
      gateway
        .connect(receiver)
        .withdraw(1, receiverWithdrawCurrencyTokenInvalidAmount, 100, 50)
    )
      .to.to.be.revertedWithCustomError(gateway, "InvalidBridgingAmount")
      .withArgs(50, 1);
  });

  it("Withdraw should fail if colored coin briding amount is less then minTokenBridgingAmount", async () => {
    await gateway.connect(owner).registerToken(myToken.target, tokenId, "", "");


    const receiverWithdrawNonCurrencyTokenInvalidAmount = structuredClone(
      receiverWithdrawNonCurrencyToken
    );
    receiverWithdrawNonCurrencyTokenInvalidAmount[0].amount = 1;

    await expect(
      gateway
        .connect(receiver)
        .withdraw(
          1,
          receiverWithdrawNonCurrencyTokenInvalidAmount,
          100,
          50)
    )
      .to.to.be.revertedWithCustomError(gateway, "InvalidBridgingAmount")
      .withArgs(50, 1);
  });


  it("Withdraw should fail if operation fee is less then minOperationFee", async () => {
    await gateway.deposit(
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      dataCurrencyToken
    );


    const receiverWithdrawCurrencyTokenInvalidAmount = structuredClone(
      receiverWithdrawCurrencyToken
    );
    receiverWithdrawCurrencyTokenInvalidAmount[0].amount = 1;

    await expect(
      gateway
        .connect(receiver)
        .withdraw(1, receiverWithdrawCurrencyTokenInvalidAmount, 100, 30)
    )
      .to.to.be.revertedWithCustomError(gateway, "InsufficientFee")
      .withArgs(50, 30);
  });

  it("Bunch of consecutive deposits then consecutive withdrawals", async () => {
    const nativeTokenWalletAddress = await nativeTokenWallet.getAddress();
    const treasuryAddress = await gateway.treasuryAddress();

    const blockNumber = await ethers.provider.getBlockNumber();
    const abiCoder = new ethers.AbiCoder();

    let addresses = [];

    for (let i = 0; i < 100; i++) {
      addresses.push(ethers.Wallet.createRandom().address);
    }

    let dataArray = [];

    for (let i = 0; i < 100; i++) {
      const data = abiCoder.encode(
        ["tuple(uint64, uint64, uint256, tuple(address, uint256, uint256)[], uint256, address)"],
        [[i + 1, blockNumber + 100, 1, [[addresses[i], 200, 1]], (await ethers.provider.getNetwork()).chainId, await gateway.getAddress()]]
      );
      dataArray.push(data);
    }

    const depositTXs = [];
    for (let i = 0; i < 100; i++) {
      const depositTX = await gateway.deposit(
        "0x7465737400000000000000000000000000000000000000000000000000000000",
        "0x7465737400000000000000000000000000000000000000000000000000000000",
        dataArray[i]
      );
      depositTXs.push(depositTX);
    }

    for (let i = 0; i < 100; i++) {
      const depositReceipt = await depositTXs[i].wait();
      const depositEvent = depositReceipt.logs.find(
        (log: any) => log.fragment && log.fragment.name === "Deposit"
      );

      expect(depositEvent?.args?.data).to.equal(dataArray[i]);
    }


    const nativeTokenWalletBefore = await currencyToken.balanceOf(
      nativeTokenWalletAddress
    );
    const treasuryAddressBefore = await currencyToken.balanceOf(
      treasuryAddress
    );

    for (let i = 0; i < 100; i++) {
      const withdrawTx = await gateway
        .connect(receiver)
        .withdraw(1, receiverWithdrawCurrencyToken, 100, 50);
      const withdrawReceipt = await withdrawTx.wait();
      const withdrawEvent = withdrawReceipt.logs.find(
        (log: any) => log.fragment && log.fragment.name === "Withdraw"
      );

      let nativeTokenWalletAfter = await currencyToken.balanceOf(
        nativeTokenWalletAddress
      );
      let treasuryAddressAfter = await currencyToken.balanceOf(
        treasuryAddress
      );

      expect(nativeTokenWalletAfter).to.equal(
        nativeTokenWalletBefore + BigInt(200 * (i + 1))
      );
      expect(treasuryAddressAfter).to.equal(
        treasuryAddressBefore + BigInt(50 * (i + 1))
      );

      expect(withdrawEvent?.args?.destinationChainId).to.equal(1);
      expect(withdrawEvent?.args?.sender).to.equal(receiver);
      expect(withdrawEvent?.args?.receivers[0].receiver).to.equal(
        receiver.address
      );
      expect(withdrawEvent?.args?.receivers[0].amount).to.equal(100);
      expect(withdrawEvent?.args?.fee).to.equal(100);
      expect(withdrawEvent?.args?.operationFee).to.equal(50);
      expect(withdrawEvent?.args?.value).to.equal(200);
    }
  });

  it("Bunch of consecutive deposits/withraws", async () => {
    const nativeTokenWalletAddress = await nativeTokenWallet.getAddress();
    const treasuryAddress = await gateway.treasuryAddress();

    const blockNumber = await ethers.provider.getBlockNumber();
    const abiCoder = new ethers.AbiCoder();

    let addresses = [];

    for (let i = 0; i < 100; i++) {
      addresses.push(ethers.Wallet.createRandom().address);
    }

    let dataArray = [];

    for (let i = 0; i < 100; i++) {
      const data = abiCoder.encode(
        ["tuple(uint64, uint64, uint256, tuple(address, uint256, uint256)[], uint256, address)"],
        [[i + 1, blockNumber + 100, 1, [[addresses[i], 200, 1]], (await ethers.provider.getNetwork()).chainId, await gateway.getAddress()]]
      );
      dataArray.push(data);
    }

    const depositTXs = [];
    for (let i = 0; i < 100; i++) {
      const depositTX = await gateway.deposit(
        "0x7465737400000000000000000000000000000000000000000000000000000000",
        "0x7465737400000000000000000000000000000000000000000000000000000000",
        dataArray[i]
      );
      depositTXs.push(depositTX);
    }


    let nativeTokenWalletBefore = await currencyToken.balanceOf(
      nativeTokenWalletAddress
    );
    let treasuryAddressBefore = await currencyToken.balanceOf(
      treasuryAddress
    );

    for (let i = 0; i < 100; i++) {
      const depositReceipt = await depositTXs[i].wait();
      const depositEvent = depositReceipt.logs.find(
        (log: any) => log.fragment && log.fragment.name === "Deposit"
      );

      expect(depositEvent?.args?.data).to.equal(dataArray[i]);

      const withdrawTx = await gateway
        .connect(receiver)
        .withdraw(1, receiverWithdrawCurrencyToken, 100, 50);
      const withdrawReceipt = await withdrawTx.wait();
      const withdrawEvent = withdrawReceipt.logs.find(
        (log: any) => log.fragment && log.fragment.name === "Withdraw"
      );

      let nativeTokenWalletAfter = await currencyToken.balanceOf(
        nativeTokenWalletAddress
      );
      let treasuryAddressAfter = await currencyToken.balanceOf(
        treasuryAddress
      );

      expect(nativeTokenWalletAfter).to.equal(
        nativeTokenWalletBefore + BigInt(200 * (i + 1))
      );
      expect(treasuryAddressAfter).to.equal(
        treasuryAddressBefore + BigInt(50 * (i + 1))
      );

      expect(withdrawEvent?.args?.destinationChainId).to.equal(1);
      expect(withdrawEvent?.args?.sender).to.equal(receiver);
      expect(withdrawEvent?.args?.receivers[0].receiver).to.equal(
        receiver.address
      );
      expect(withdrawEvent?.args?.receivers[0].amount).to.equal(100);
      expect(withdrawEvent?.args?.fee).to.equal(100);
      expect(withdrawEvent?.args?.operationFee).to.equal(50);
      expect(withdrawEvent?.args?.value).to.equal(200);
    }
  });
  it("Fund should pull currency into the wallet and emit FundsDeposited", async function () {
    const nativeTokenWalletAddress = await nativeTokenWallet.getAddress();
    const nativeTokenWalletBefore = await currencyToken.balanceOf(
      nativeTokenWalletAddress
    );
    const ownerBefore = await currencyToken.balanceOf(owner.address);

    await expect(gateway.fund(100))
      .to.emit(gateway, "FundsDeposited")
      .withArgs(owner.address, 100);

    expect(await currencyToken.balanceOf(nativeTokenWalletAddress)).to.equal(
      nativeTokenWalletBefore + 100n
    );
    expect(await currencyToken.balanceOf(owner.address)).to.equal(
      ownerBefore - 100n
    );
  });

  it("Fund should fail without a currency allowance", async function () {
    await currencyToken.approve(gateway.target, 0);

    await expect(gateway.fund(100)).to.be.revertedWithCustomError(
      currencyToken,
      "ERC20InsufficientAllowance"
    );
  });

  it("Gateway should reject native value", async function () {
    await expect(
      owner.sendTransaction({
        to: gateway.target,
        value: ethers.parseUnits("100", "wei"),
      })
    ).to.be.reverted;
  });

  it("currencyToken should return the wallet currency", async function () {
    expect(await gateway.currencyToken()).to.equal(currencyToken.target);
    expect(await nativeTokenWallet.currencyToken()).to.equal(
      currencyToken.target
    );
  });

  it("Deposit should emit TTLExpired if TTL expired", async () => {
    const blockNumber = await ethers.provider.getBlockNumber();
    const abiCoder = new ethers.AbiCoder();
    const address = ethers.Wallet.createRandom().address;
    const dataTTLExpired = abiCoder.encode(
      [
        "tuple(uint64, uint64, uint256, tuple(address, uint256, uint16)[], uint256, address)",
      ],
      [[1, blockNumber - 1, 1, [[address, 100, 1]], (await ethers.provider.getNetwork()).chainId, await gateway.getAddress()]]
    );

    const depositTx = await gateway.deposit(
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      "0x7465737400000000000000000000000000000000000000000000000000000000",
      dataTTLExpired
    );
    const depositReceipt = await depositTx.wait();
    const ttlEvent = depositReceipt.logs.find(
      (log: any) => log.fragment.name === "TTLExpired"
    );
    const depositEvent = depositReceipt.logs.find(
      (log: any) => log.fragment && log.fragment.name === "Deposit"
    );

    expect(ttlEvent?.args?.data).to.equal(dataTTLExpired);
    expect(depositEvent?.args?.data).to.be.undefined;
  });

  let tokenId = 2n;
  let currencyToken: any;
  let owner: any;
  let receiver: any;
  let treasury: any;
  let gateway: any;
  let nativeTokenPredicate: any;
  let nativeTokenWallet: any;
  let tokenFactory: any;
  let validatorsc: any;
  let receiverWithdrawCurrencyToken: any;
  let receiverWithdrawNonCurrencyToken: any;
  let dataCurrencyToken: any;
  let myToken: any;

  beforeEach(async function () {
    const fixture = await loadFixture(deployGatewayFixtures);

    currencyToken = fixture.currencyToken;
    owner = fixture.owner;
    receiver = fixture.receiver;
    treasury = fixture.treasury;
    gateway = fixture.gateway;
    nativeTokenPredicate = fixture.nativeTokenPredicate;
    nativeTokenWallet = fixture.nativeTokenWallet;
    tokenFactory = fixture.tokenFactory;
    validatorsc = fixture.validatorsc;
    receiverWithdrawCurrencyToken = fixture.receiverWithdrawCurrencyToken;
    receiverWithdrawNonCurrencyToken = fixture.receiverWithdrawNonCurrencyToken;
    dataCurrencyToken = fixture.dataCurrencyToken;
    myToken = fixture.myToken;
  });
});
