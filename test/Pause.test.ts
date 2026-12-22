import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { deployGatewayFixtures } from "./fixtures";

describe("Gateway pause", function () {
  const signature =
    "0x7465737400000000000000000000000000000000000000000000000000000000";

  it("Should not be paused after deployment", async () => {
    expect(await gateway.paused()).to.equal(false);
  });

  it("Pause should fail if not called by owner", async () => {
    await expect(gateway.connect(receiver).pause())
      .to.be.revertedWithCustomError(gateway, "OwnableUnauthorizedAccount")
      .withArgs(receiver.address);
  });

  it("Unpause should fail if not called by owner", async () => {
    await gateway.pause();

    await expect(gateway.connect(receiver).unpause())
      .to.be.revertedWithCustomError(gateway, "OwnableUnauthorizedAccount")
      .withArgs(receiver.address);
  });

  it("Owner should pause and unpause", async () => {
    await expect(gateway.pause())
      .to.emit(gateway, "Paused")
      .withArgs(owner.address);
    expect(await gateway.paused()).to.equal(true);

    await expect(gateway.unpause())
      .to.emit(gateway, "Unpaused")
      .withArgs(owner.address);
    expect(await gateway.paused()).to.equal(false);
  });

  it("Pause should fail if already paused", async () => {
    await gateway.pause();

    await expect(gateway.pause()).to.be.revertedWithCustomError(
      gateway,
      "EnforcedPause"
    );
  });

  it("Unpause should fail if not paused", async () => {
    await expect(gateway.unpause()).to.be.revertedWithCustomError(
      gateway,
      "ExpectedPause"
    );
  });

  it("Withdraw should revert while paused", async () => {
    await gateway.pause();

    await expect(
      gateway
        .connect(receiver)
        .withdraw(1, receiverWithdrawCurrencyToken, 100, 50)
    ).to.be.revertedWithCustomError(gateway, "EnforcedPause");
  });

  it("Deposit should revert while paused", async () => {
    await gateway.pause();

    await expect(
      gateway.deposit(signature, signature, dataCurrencyToken)
    ).to.be.revertedWithCustomError(gateway, "EnforcedPause");
  });

  it("Fund should work while paused", async () => {
    await gateway.pause();

    await expect(gateway.fund(100))
      .to.emit(gateway, "FundsDeposited")
      .withArgs(owner.address, 100);
  });

  it("Withdraw and deposit should work again after unpause", async () => {
    await gateway.pause();
    await gateway.unpause();

    await expect(gateway.deposit(signature, signature, dataCurrencyToken)).to
      .not.be.reverted;
    await expect(
      gateway
        .connect(receiver)
        .withdraw(1, receiverWithdrawCurrencyToken, 100, 50)
    ).to.not.be.reverted;
  });

  let owner: any;
  let receiver: any;
  let gateway: any;
  let receiverWithdrawCurrencyToken: any;
  let dataCurrencyToken: any;

  beforeEach(async function () {
    const fixture = await loadFixture(deployGatewayFixtures);

    owner = fixture.owner;
    receiver = fixture.receiver;
    gateway = fixture.gateway;
    receiverWithdrawCurrencyToken = fixture.receiverWithdrawCurrencyToken;
    dataCurrencyToken = fixture.dataCurrencyToken;
  });
});
