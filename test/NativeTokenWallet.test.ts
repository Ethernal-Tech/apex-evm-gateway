import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";
import {
  deployGatewayFixtures,
  impersonateAsContractAndMintFunds,
} from "./fixtures";

describe("NativeTokenWallet Contract", function () {
  it("Initialize should fail if the currency token is not a contract", async () => {
    const NativeTokenWallet = await ethers.getContractFactory("NativeTokenWallet");
    const logic = await NativeTokenWallet.deploy();
    const Proxy = await ethers.getContractFactory("ERC1967Proxy");

    for (const currency of [ethers.ZeroAddress, receiver.address]) {
      await expect(
        Proxy.deploy(
          logic.target,
          NativeTokenWallet.interface.encodeFunctionData("initialize", [currency])
        )
      )
        .to.be.revertedWithCustomError(NativeTokenWallet, "NotContractAddress")
        .withArgs(currency);
    }
  });

  it("Should reject native value", async () => {
    await expect(
      owner.sendTransaction({
        to: nativeTokenWallet.target,
        value: ethers.parseUnits("1", "wei"),
      })
    ).to.be.reverted;
  });

  it("SetDependencies should fail if Predicate is Zero Address", async () => {
    await expect(
      nativeTokenWallet.connect(owner).setDependencies(ethers.ZeroAddress)
    )
      .to.be.revertedWithCustomError(nativeTokenWallet, "NotContractAddress")
      .withArgs(ethers.ZeroAddress);
  });

  it("SetDependencies will fail if not called by owner", async () => {
    await expect(
      nativeTokenWallet
        .connect(receiver)
        .setDependencies(nativeTokenPredicate.target)
    ).to.be.revertedWithCustomError(
      nativeTokenPredicate,
      "OwnableUnauthorizedAccount"
    );
  });

  it("SetDependencies and validate initialization", async () => {
    await expect(
      nativeTokenWallet
        .connect(owner)
        .setDependencies(nativeTokenPredicate.target)
    ).to.not.be.reverted;
    expect(await nativeTokenWallet.predicateAddress()).to.equal(
      nativeTokenPredicate.target
    );
    expect(await nativeTokenWallet.owner()).to.equal(owner.address);
  });

  it("Mint will fail if not called by Predicate or Owner", async function () {
    await expect(
      nativeTokenWallet.deposit(receiver.address, 100, 1, true)
    ).to.be.revertedWithCustomError(nativeTokenWallet, "NotPredicate");
  });

  it("Deposit success", async function () {
    const nativeTokenWalletAddress = await nativeTokenWallet.getAddress();

    const randomAmount = Math.floor(Math.random() * 1000000 + 1);

    const receiverBalanceBefore = await currencyToken.balanceOf(receiver);
    const nativeTokenWalletBefore = await currencyToken.balanceOf(
      nativeTokenWalletAddress
    );

    const nativeTokenPredicateContract =
      await impersonateAsContractAndMintFunds(
        await nativeTokenPredicate.target
      );

    await nativeTokenWallet
      .connect(nativeTokenPredicateContract)
      .deposit(receiver.address, randomAmount, 1, true);

    const receiverBalanceAfter = await currencyToken.balanceOf(receiver);
    const nativeTokenWalletAfter = await currencyToken.balanceOf(
      nativeTokenWalletAddress
    );

    expect(receiverBalanceAfter).to.equal(
      receiverBalanceBefore + BigInt(randomAmount)
    );
    expect(nativeTokenWalletAfter).to.equal(
      nativeTokenWalletBefore - BigInt(randomAmount)
    );
  });

  let currencyToken: any;
  let owner: any;
  let receiver: any;
  let nativeTokenPredicate: any;
  let nativeTokenWallet: any;

  beforeEach(async function () {
    const fixture = await loadFixture(deployGatewayFixtures);

    currencyToken = fixture.currencyToken;
    owner = fixture.owner;
    receiver = fixture.receiver;
    nativeTokenPredicate = fixture.nativeTokenPredicate;
    nativeTokenWallet = fixture.nativeTokenWallet;
  });
});
