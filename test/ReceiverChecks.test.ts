import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { deployGatewayFixtures, impersonateAsContractAndMintFunds } from "./fixtures";

// Tempo precompiles are replaced by mocks placed at their addresses with hardhat_setCode;
// the fixture already places the address registry mock.
const TIP403_REGISTRY = "0x403c000000000000000000000000000000000000";
const PROTOCOL_ADDRESSES = [
  "0xB10C000000000000000000000000000000000000", // ReceivePolicyGuard
  "0xfeEC000000000000000000000000000000000000", // FeeManager
  "0xDEc0000000000000000000000000000000000000", // Stablecoin DEX
  "0x4d50500000000000000000000000000000000000", // TIP20ChannelReserve
];
// TIP-20 token addresses: 12-byte prefix 0x20c000000000000000000000
const LOCK_UNLOCK_TIP20 = ethers.getAddress("0x20c0000000000000000000000000000000000042");
const MINTED_TIP20 = ethers.getAddress("0x20c0000000000000000000000000000000000043");
const CURRENCY_TIP20 = ethers.getAddress("0x20c0000000000000000000000000000000000044");

const CURRENCY_ID = 1;
const LOCK_UNLOCK_ID = 5;
const MINTED_ID = 6;
const FACTORY_TOKEN_ID = 8;
const UNREGISTERED_ID = 9;
const POLICY_ID = 7;
const CURRENCY_POLICY_ID = 11;
const SIG = "0x7465737400000000000000000000000000000000000000000000000000000000";

describe("Receiver checks", function () {
  async function deployWithTempoMocks() {
    const fixture = await deployGatewayFixtures();
    const { hre, gateway, nativeTokenWallet, nativeTokenPredicate } = fixture;

    async function placeMock(name: string, address: string) {
      const Factory = await ethers.getContractFactory(name);
      const instance = await Factory.deploy();
      await instance.waitForDeployment();
      const code = await ethers.provider.getCode(instance.target);
      await hre.network.provider.send("hardhat_setCode", [address, code]);
      return Factory.attach(address);
    }

    const registry: any = await placeMock("TIP403RegistryMock", TIP403_REGISTRY);
    const lockUnlockToken: any = await placeMock("TIP20Mock", LOCK_UNLOCK_TIP20);
    const mintedToken: any = await placeMock("TIP20Mock", MINTED_TIP20);
    await lockUnlockToken.setTransferPolicyId(POLICY_ID);
    await mintedToken.setTransferPolicyId(POLICY_ID);

    await gateway.registerToken(LOCK_UNLOCK_TIP20, LOCK_UNLOCK_ID, "Lock", "LCK");
    await lockUnlockToken.mint(nativeTokenWallet.target, 1_000_000n);

    // A minted TIP-20 cannot be created through registerToken on Hardhat, so the
    // predicate registers it directly
    const predicate = await impersonateAsContractAndMintFunds(
      await nativeTokenPredicate.getAddress()
    );
    await nativeTokenWallet
      .connect(predicate)
      .setTokenInfo(MINTED_ID, MINTED_TIP20, false);

    // ERC20 created by TokenFactory and minted by the wallet (not TIP-20)
    await gateway.registerToken(ethers.ZeroAddress, FACTORY_TOKEN_ID, "Factory", "FCT");
    const factoryToken: any = await ethers.getContractAt(
      "MyToken",
      await gateway.getTokenAddress(FACTORY_TOKEN_ID)
    );

    const currencyTip20: any = await placeMock("TIP20Mock", CURRENCY_TIP20);
    await currencyTip20.setTransferPolicyId(CURRENCY_POLICY_ID);

    return { ...fixture, hre, registry, lockUnlockToken, mintedToken, factoryToken };
  }

  // The fixture currency is a plain ERC20; this points the wallet's currencyToken at a
  // TIP-20 mock with its own policy, as on Tempo
  async function useTip20Currency() {
    const { hre } = await loadFixture(deployWithTempoMocks);
    const current = ethers.zeroPadValue(
      (await nativeTokenWallet.currencyToken()).toLowerCase(),
      32
    );

    for (let slot = 0; slot < 16; slot++) {
      if ((await ethers.provider.getStorage(nativeTokenWallet.target, slot)) === current) {
        await hre.network.provider.send("hardhat_setStorageAt", [
          nativeTokenWallet.target,
          ethers.toQuantity(slot),
          ethers.zeroPadValue(CURRENCY_TIP20, 32),
        ]);
        expect(await nativeTokenWallet.currencyToken()).to.equal(CURRENCY_TIP20);
        return;
      }
    }

    throw new Error("currencyToken slot not found");
  }

  async function depositData(receivers: [string, bigint, number][]) {
    const blockNumber = await ethers.provider.getBlockNumber();
    const chainId = (await ethers.provider.getNetwork()).chainId;
    return new ethers.AbiCoder().encode(
      [
        "tuple(uint64, uint64, uint256, tuple(address, uint256, uint256)[], uint256, address)",
      ],
      [[1, blockNumber + 100, 1, receivers, chainId, await gateway.getAddress()]]
    );
  }

  const allowed = (tokenId: number, receiver: string) =>
    gateway.isReceiverAllowed(tokenId, receiver);

  let gateway: any;
  let nativeTokenWallet: any;
  let registry: any;
  let addressRegistry: any;
  let lockUnlockToken: any;
  let mintedToken: any;
  let factoryToken: any;
  let receiver: any;
  let owner: any;

  beforeEach(async function () {
    const fixture = await loadFixture(deployWithTempoMocks);
    gateway = fixture.gateway;
    nativeTokenWallet = fixture.nativeTokenWallet;
    registry = fixture.registry;
    addressRegistry = fixture.addressRegistry;
    lockUnlockToken = fixture.lockUnlockToken;
    mintedToken = fixture.mintedToken;
    factoryToken = fixture.factoryToken;
    receiver = fixture.receiver;
    owner = fixture.owner;
  });

  describe("Address checks (every token)", function () {
    it("Should allow a normal receiver", async () => {
      expect(await allowed(CURRENCY_ID, receiver.address)).to.equal(true);
      expect(await allowed(LOCK_UNLOCK_ID, receiver.address)).to.equal(true);
      expect(await allowed(MINTED_ID, receiver.address)).to.equal(true);
    });

    it("Should reject the zero address", async () => {
      expect(await allowed(CURRENCY_ID, ethers.ZeroAddress)).to.equal(false);
    });

    it("Should reject TIP-20 token addresses", async () => {
      expect(await allowed(CURRENCY_ID, LOCK_UNLOCK_TIP20)).to.equal(false);
      expect(
        await allowed(CURRENCY_ID, "0x20c000000000000000000000ffffffffffffffff")
      ).to.equal(false);
    });

    it("Should allow addresses that only share the first bytes of the TIP-20 prefix", async () => {
      expect(
        await allowed(CURRENCY_ID, "0x20c0aaaa00000000000000000000000000000000")
      ).to.equal(true);
    });

    it("Should reject Tempo protocol addresses", async () => {
      // on Tempo every precompile has the code 0xef
      const { hre } = await loadFixture(deployWithTempoMocks);
      for (const address of PROTOCOL_ADDRESSES) {
        await hre.network.provider.send("hardhat_setCode", [address, "0xef"]);
        expect(await allowed(CURRENCY_ID, address), address).to.equal(false);
      }
    });

    it("Should reject any address with the Tempo precompile code", async () => {
      const { hre } = await loadFixture(deployWithTempoMocks);
      const precompile = "0x4E4F4E4345000000000000000000000000000000"; // nonce precompile
      expect(await allowed(CURRENCY_ID, precompile)).to.equal(true);

      await hre.network.provider.send("hardhat_setCode", [precompile, "0xef"]);
      expect(await allowed(CURRENCY_ID, precompile)).to.equal(false);
    });

    it("Should reject the wallet itself", async () => {
      expect(await allowed(CURRENCY_ID, await nativeTokenWallet.getAddress())).to.equal(
        false
      );
    });

    it("Should reject an unregistered token ID", async () => {
      expect(await allowed(UNREGISTERED_ID, receiver.address)).to.equal(false);
    });

    it("Should reject every receiver while the Gateway is paused", async () => {
      await gateway.pause();

      expect(await allowed(CURRENCY_ID, receiver.address)).to.equal(false);
      expect(
        await nativeTokenWallet.isReceiverAllowed(receiver.address, CURRENCY_ID, true)
      ).to.equal(true);
    });
  });

  describe("TIP-20 policy checks", function () {
    it("Should use the recipient check, not isAuthorized", async () => {
      // the mock's isAuthorized always returns false
      expect(await registry.isAuthorized(POLICY_ID, receiver.address)).to.equal(false);
      expect(await allowed(LOCK_UNLOCK_ID, receiver.address)).to.equal(true);
    });

    it("Should reject a receiver that the transfer policy blocks", async () => {
      await registry.setBlockedRecipient(POLICY_ID, receiver.address, true);

      expect(await allowed(LOCK_UNLOCK_ID, receiver.address)).to.equal(false);
    });

    it("Should reject every receiver when the policy blocks the wallet as sender", async () => {
      await registry.setBlockedSender(POLICY_ID, nativeTokenWallet.target, true);

      expect(await allowed(LOCK_UNLOCK_ID, receiver.address)).to.equal(false);
    });

    it("Should reject a receiver whose receive policy would hold the transfer", async () => {
      await registry.setReceivePolicyBlocks(receiver.address, true);

      expect(await allowed(LOCK_UNLOCK_ID, receiver.address)).to.equal(false);
      expect(await allowed(MINTED_ID, receiver.address)).to.equal(false);
    });

    it("Should use the mint-recipient check for minted tokens", async () => {
      await registry.setBlockedMintRecipient(POLICY_ID, receiver.address, true);

      expect(await allowed(MINTED_ID, receiver.address)).to.equal(false);
      expect(await allowed(LOCK_UNLOCK_ID, receiver.address)).to.equal(true);
    });

    it("Should not apply transfer recipient and sender checks to minted tokens", async () => {
      await registry.setBlockedRecipient(POLICY_ID, receiver.address, true);
      await registry.setBlockedSender(POLICY_ID, nativeTokenWallet.target, true);

      expect(await allowed(MINTED_ID, receiver.address)).to.equal(true);
    });

    it("Should reject every token when the TIP-20 currency's policy blocks the wallet as sender", async () => {
      await useTip20Currency();
      expect(await allowed(FACTORY_TOKEN_ID, receiver.address)).to.equal(true);

      await registry.setBlockedSender(CURRENCY_POLICY_ID, nativeTokenWallet.target, true);

      // the relayer fee of every batch is paid in the currency from the wallet
      expect(await allowed(CURRENCY_ID, receiver.address)).to.equal(false);
      expect(await allowed(LOCK_UNLOCK_ID, receiver.address)).to.equal(false);
      expect(await allowed(MINTED_ID, receiver.address)).to.equal(false);
      expect(await allowed(FACTORY_TOKEN_ID, receiver.address)).to.equal(false);
    });

    it("Should not reject other tokens for the TIP-20 currency's receiver checks", async () => {
      await useTip20Currency();
      await registry.setBlockedRecipient(CURRENCY_POLICY_ID, receiver.address, true);

      expect(await allowed(CURRENCY_ID, receiver.address)).to.equal(false);
      expect(await allowed(FACTORY_TOKEN_ID, receiver.address)).to.equal(true);
      expect(await allowed(LOCK_UNLOCK_ID, receiver.address)).to.equal(true);
    });

    it("Should not apply policy checks to a currency that is not a TIP-20", async () => {
      // the fixture currency is a plain ERC20 at a non-TIP-20 address
      await registry.setBlockedRecipient(0, receiver.address, true);
      await registry.setReceivePolicyBlocks(receiver.address, true);

      expect(await allowed(CURRENCY_ID, receiver.address)).to.equal(true);
    });
  });

  describe("Virtual addresses", function () {
    const virtualAddress = "0x5D2720A4FdfdFdfdFDFdFDFdFdfd0000000000A1";

    it("Should check the master of a registered virtual address", async () => {
      await addressRegistry.setMaster(virtualAddress, receiver.address);
      expect(await allowed(LOCK_UNLOCK_ID, virtualAddress)).to.equal(true);

      await registry.setBlockedRecipient(POLICY_ID, receiver.address, true);
      expect(await allowed(LOCK_UNLOCK_ID, virtualAddress)).to.equal(false);
    });

    it("Should reject an unregistered virtual address", async () => {
      await addressRegistry.setUnregisteredVirtual(virtualAddress, true);

      expect(await allowed(LOCK_UNLOCK_ID, virtualAddress)).to.equal(false);
      expect(await allowed(FACTORY_TOKEN_ID, virtualAddress)).to.equal(false);
    });

    it("Should reject a registered virtual address for tokens that are not TIP-20", async () => {
      // the master would never get them: only TIP-20 tokens forward from a virtual address
      await addressRegistry.setMaster(virtualAddress, receiver.address);

      expect(await allowed(FACTORY_TOKEN_ID, virtualAddress)).to.equal(false);
      // the fixture currency is a plain ERC20 at a non-TIP-20 address
      expect(await allowed(CURRENCY_ID, virtualAddress)).to.equal(false);
      expect(await allowed(FACTORY_TOKEN_ID, receiver.address)).to.equal(true);
    });
  });

  describe("Deposit", function () {
    it("Should pay a TIP-20 receiver that passes the checks", async () => {
      const data = await depositData([[receiver.address, 100n, LOCK_UNLOCK_ID]]);

      await gateway.deposit(SIG, SIG, data);

      expect(await lockUnlockToken.balanceOf(receiver.address)).to.equal(100n);
    });

    it("Should mint a minted TIP-20 to a receiver that passes the checks", async () => {
      const data = await depositData([[receiver.address, 100n, MINTED_ID]]);

      await gateway.deposit(SIG, SIG, data);

      expect(await mintedToken.balanceOf(receiver.address)).to.equal(100n);
    });

    it("Should mint a TokenFactory token to a normal receiver", async () => {
      const data = await depositData([[receiver.address, 100n, FACTORY_TOKEN_ID]]);

      await gateway.deposit(SIG, SIG, data);

      expect(await factoryToken.balanceOf(receiver.address)).to.equal(100n);
    });

    it("Should revert when minting a TokenFactory token to a virtual address", async () => {
      const virtualAddress = "0x5D2720A4FdfdFdfdFDFdFDFdFdfd0000000000A1";
      await addressRegistry.setMaster(virtualAddress, receiver.address);
      const data = await depositData([[virtualAddress, 100n, FACTORY_TOKEN_ID]]);

      await expect(gateway.deposit(SIG, SIG, data))
        .to.be.revertedWithCustomError(nativeTokenWallet, "ReceiverNotAllowed")
        .withArgs(virtualAddress, FACTORY_TOKEN_ID);
    });

    it("Should revert the whole batch if one receiver is not allowed", async () => {
      const other = ethers.Wallet.createRandom().address;
      await registry.setReceivePolicyBlocks(other, true);
      const data = await depositData([
        [receiver.address, 100n, LOCK_UNLOCK_ID],
        [other, 100n, LOCK_UNLOCK_ID],
      ]);

      await expect(gateway.deposit(SIG, SIG, data))
        .to.be.revertedWithCustomError(nativeTokenWallet, "ReceiverNotAllowed")
        .withArgs(other, LOCK_UNLOCK_ID);
      expect(await lockUnlockToken.balanceOf(receiver.address)).to.equal(0n);
    });

    it("Should revert when paying the currency to a protocol address", async () => {
      const { hre } = await loadFixture(deployWithTempoMocks);
      await hre.network.provider.send("hardhat_setCode", [PROTOCOL_ADDRESSES[1], "0xef"]);
      const data = await depositData([[PROTOCOL_ADDRESSES[1], 100n, CURRENCY_ID]]);

      await expect(gateway.deposit(SIG, SIG, data))
        .to.be.revertedWithCustomError(nativeTokenWallet, "ReceiverNotAllowed")
        .withArgs(PROTOCOL_ADDRESSES[1], CURRENCY_ID);
    });

    it("Should revert when the policy blocks the wallet as sender", async () => {
      await registry.setBlockedSender(POLICY_ID, nativeTokenWallet.target, true);
      const data = await depositData([[receiver.address, 100n, LOCK_UNLOCK_ID]]);

      await expect(
        gateway.deposit(SIG, SIG, data)
      ).to.be.revertedWithCustomError(nativeTokenWallet, "ReceiverNotAllowed");
    });
  });
});
