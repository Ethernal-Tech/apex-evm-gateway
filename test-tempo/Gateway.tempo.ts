import { expect } from "chai";
import { ethers, network } from "hardhat";

// Runs against a real Tempo node (local node in CI, Moderato manually):
//   npx hardhat test --network tempoLocal test-tempo/*.ts
//
// Tempo has no native coin: fees are paid in USD TIP-20 stablecoins and any call with
// `value > 0` is rejected. The currency is the TIP-20 pathUSD and the lock/unlock token
// is the TIP-20 AlphaUSD; both are funded on the local node's development accounts.
//
// A real Tempo node has neither the Blade BLS precompile nor Hardhat's setCode and
// snapshots, so signatures are accepted by ValidatorsMock (the Solidity BLS verifier is
// covered by test/BLSVerifier.test.ts, which also runs on Tempo) and state is shared
// between tests. Senders pay their own fees in pathUSD, so exact balance checks are only
// made on addresses that never send transactions.
const PATH_USD = ethers.getAddress("0x20c0000000000000000000000000000000000000");
const ALPHA_USD = ethers.getAddress("0x20c0000000000000000000000000000000000001");

const CURRENCY_TOKEN_ID = 1;
const LOCK_UNLOCK_TOKEN_ID = 2;
const MINT_BURN_TOKEN_ID = 4;
// Tempo amounts have 6 decimals in the bridge, so TokenFactory tokens do too
const TOKEN_DECIMALS = 6;
const DESTINATION_CHAIN_ID = 1;
const SIGNATURE =
  "0x7465737400000000000000000000000000000000000000000000000000000000";

describe("Gateway on a Tempo node", function () {
  this.timeout(10 * 60 * 1000);

  let owner: any;
  let user: any;
  let treasury: string;
  let gateway: any;
  let nativeTokenWallet: any;
  let currency: any;
  let lockUnlockToken: any;
  let mintBurnToken: any;
  let batchId = 0;

  async function deployProxy(name: string, initArgs: any[]) {
    const Factory = await ethers.getContractFactory(name);
    const logic = await Factory.deploy();
    await logic.waitForDeployment();

    const Proxy = await ethers.getContractFactory("ERC1967Proxy");
    const proxy = await Proxy.deploy(
      logic.target,
      Factory.interface.encodeFunctionData("initialize", initArgs)
    );
    await proxy.waitForDeployment();

    return Factory.attach(proxy.target);
  }

  async function send(txPromise: Promise<any>) {
    const tx = await txPromise;
    return tx.wait();
  }

  async function depositData(
    feeAmount: bigint,
    receivers: [string, bigint, number][]
  ) {
    batchId++;
    const blockNumber = await ethers.provider.getBlockNumber();
    const chainId = (await ethers.provider.getNetwork()).chainId;
    // the batch is bound to this chain and this Gateway
    return new ethers.AbiCoder().encode(
      [
        "tuple(uint64, uint64, uint256, tuple(address, uint256, uint16)[], uint256, address)",
      ],
      [
        [
          batchId,
          blockNumber + 1000,
          feeAmount,
          receivers,
          chainId,
          gateway.target,
        ],
      ]
    );
  }

  async function expectRejected(txPromise: Promise<any>, message: string) {
    let error: any;
    try {
      await (await txPromise).wait();
    } catch (e) {
      error = e;
    }
    expect(error, "transaction should fail").to.not.be.undefined;
    expect(String(error?.message ?? error)).to.contain(message);
  }

  before(async function () {
    if (!["tempoLocal", "moderato"].includes(network.name)) {
      this.skip();
    }

    [owner, user] = await ethers.getSigners();
    treasury = ethers.Wallet.createRandom().address;

    currency = await ethers.getContractAt("IERC20", PATH_USD);
    lockUnlockToken = await ethers.getContractAt("IERC20", ALPHA_USD);

    const validators = await (
      await ethers.getContractFactory("ValidatorsMock")
    ).deploy();
    await validators.waitForDeployment();

    const MyToken = await ethers.getContractFactory("MyToken");
    const myTokenLogic = await MyToken.deploy(TOKEN_DECIMALS);
    await myTokenLogic.waitForDeployment();

    nativeTokenWallet = await deployProxy("NativeTokenWallet", [PATH_USD]);
    const nativeTokenPredicate = await deployProxy("NativeTokenPredicate", []);
    gateway = await deployProxy("Gateway", [100, 50, 50, 50, CURRENCY_TOKEN_ID]);
    const tokenFactory = await deployProxy("TokenFactory", [
      gateway.target,
      myTokenLogic.target,
      nativeTokenWallet.target,
    ]);

    await send(
      gateway.setDependencies(
        nativeTokenPredicate.target,
        tokenFactory.target,
        validators.target
      )
    );
    await send(
      nativeTokenPredicate.setDependencies(
        gateway.target,
        nativeTokenWallet.target
      )
    );
    await send(nativeTokenWallet.setDependencies(nativeTokenPredicate.target));
    await send(gateway.setTreasuryAddress(treasury));
    await send(
      gateway.registerToken(ALPHA_USD, LOCK_UNLOCK_TOKEN_ID, "AlphaUSD", "AUSD")
    );
    await send(
      gateway.registerToken(ethers.ZeroAddress, MINT_BURN_TOKEN_ID, "Tempo AP3X", "tAP3X")
    );
    mintBurnToken = await ethers.getContractAt(
      "MyToken",
      await gateway.getTokenAddress(MINT_BURN_TOKEN_ID)
    );

    // Bridge liquidity in the wallet, and approvals for the user's withdrawals
    await send(currency.transfer(nativeTokenWallet.target, 1_000_000n));
    await send(lockUnlockToken.transfer(nativeTokenWallet.target, 1_000_000n));
    await send(currency.connect(user).approve(gateway.target, ethers.MaxUint256));
    await send(
      lockUnlockToken
        .connect(user)
        .approve(nativeTokenWallet.target, ethers.MaxUint256)
    );
  });

  it("currencyToken should return the TIP-20 currency", async () => {
    expect(await gateway.currencyToken()).to.equal(PATH_USD);
  });

  it("Withdraw should pull the currency into the wallet and treasury", async () => {
    const walletBefore = await currency.balanceOf(nativeTokenWallet.target);
    const treasuryBefore = await currency.balanceOf(treasury);

    const receipt = await send(
      gateway
        .connect(user)
        .withdraw(
          DESTINATION_CHAIN_ID,
          [{ receiver: user.address, amount: 300n, tokenId: CURRENCY_TOKEN_ID }],
          100n,
          50n
        )
    );

    expect(await currency.balanceOf(nativeTokenWallet.target)).to.equal(
      walletBefore + 400n
    );
    expect(await currency.balanceOf(treasury)).to.equal(treasuryBefore + 50n);

    const event = receipt.logs
      .map((log: any) => {
        try {
          return gateway.interface.parseLog(log);
        } catch {
          return null;
        }
      })
      .find((log: any) => log?.name === "Withdraw");
    expect(event?.args?.value).to.equal(400n);
  });

  it("Withdraw should lock the lock/unlock TIP-20 token", async () => {
    const walletBefore = await lockUnlockToken.balanceOf(
      nativeTokenWallet.target
    );

    await send(
      gateway
        .connect(user)
        .withdraw(
          DESTINATION_CHAIN_ID,
          [{ receiver: user.address, amount: 70n, tokenId: LOCK_UNLOCK_TOKEN_ID }],
          100n,
          50n
        )
    );

    expect(await lockUnlockToken.balanceOf(nativeTokenWallet.target)).to.equal(
      walletBefore + 70n
    );
  });

  it("Withdraw should fail without a currency allowance", async () => {
    await send(currency.connect(user).approve(gateway.target, 0));

    try {
      await expect(
        gateway
          .connect(user)
          .withdraw(
            DESTINATION_CHAIN_ID,
            [{ receiver: user.address, amount: 300n, tokenId: CURRENCY_TOKEN_ID }],
            100n,
            50n
          )
      ).to.be.reverted;
    } finally {
      await send(
        currency.connect(user).approve(gateway.target, ethers.MaxUint256)
      );
    }
  });

  it("Deposit should pay receivers and the relayer fee in TIP-20 tokens", async () => {
    const receiver = ethers.Wallet.createRandom().address;
    const walletCurrencyBefore = await currency.balanceOf(
      nativeTokenWallet.target
    );
    const walletTokenBefore = await lockUnlockToken.balanceOf(
      nativeTokenWallet.target
    );

    const data = await depositData(5n, [
      [receiver, 1000n, CURRENCY_TOKEN_ID],
      [receiver, 200n, LOCK_UNLOCK_TOKEN_ID],
    ]);
    const receipt = await send(gateway.deposit(SIGNATURE, SIGNATURE, data));

    expect(await currency.balanceOf(receiver)).to.equal(1000n);
    expect(await lockUnlockToken.balanceOf(receiver)).to.equal(200n);
    expect(await currency.balanceOf(nativeTokenWallet.target)).to.equal(
      walletCurrencyBefore - 1005n
    );
    expect(await lockUnlockToken.balanceOf(nativeTokenWallet.target)).to.equal(
      walletTokenBefore - 200n
    );
    console.log(`      deposit gas used: ${receipt.gasUsed}`);
  });

  it("TokenFactory token should be minted on deposit and burned on withdraw", async () => {
    expect(await mintBurnToken.decimals()).to.equal(BigInt(TOKEN_DECIMALS));

    const data = await depositData(0n, [[user.address, 2_000_000n, MINT_BURN_TOKEN_ID]]);
    await send(gateway.deposit(SIGNATURE, SIGNATURE, data));
    expect(await mintBurnToken.balanceOf(user.address)).to.equal(2_000_000n);

    // burned by the wallet, which owns the token, so the user approves only the currency
    await send(
      gateway
        .connect(user)
        .withdraw(
          DESTINATION_CHAIN_ID,
          [{ receiver: user.address, amount: 1_500_000n, tokenId: MINT_BURN_TOKEN_ID }],
          100n,
          50n
        )
    );
    expect(await mintBurnToken.balanceOf(user.address)).to.equal(500_000n);
    expect(await mintBurnToken.totalSupply()).to.equal(500_000n);
  });

  it("Fund should pull the currency into the wallet", async () => {
    await send(currency.approve(gateway.target, 500n));
    const walletBefore = await currency.balanceOf(nativeTokenWallet.target);

    await send(gateway.fund(500n));

    expect(await currency.balanceOf(nativeTokenWallet.target)).to.equal(
      walletBefore + 500n
    );
  });

  it("Native value should be rejected by the chain", async () => {
    await expectRejected(
      owner.sendTransaction({ to: gateway.target, value: 1n }),
      "value transfer not allowed"
    );
  });

  it("Pause should block withdraw and deposit but not fund, until unpause", async () => {
    await send(gateway.pause());
    expect(await gateway.paused()).to.equal(true);

    try {
      await expect(
        gateway
          .connect(user)
          .withdraw(
            DESTINATION_CHAIN_ID,
            [{ receiver: user.address, amount: 300n, tokenId: CURRENCY_TOKEN_ID }],
            100n,
            50n
          )
      ).to.be.revertedWithCustomError(gateway, "EnforcedPause");

      const data = await depositData(0n, [
        [ethers.Wallet.createRandom().address, 1n, CURRENCY_TOKEN_ID],
      ]);
      await expect(
        gateway.deposit(SIGNATURE, SIGNATURE, data)
      ).to.be.revertedWithCustomError(gateway, "EnforcedPause");

      await send(currency.approve(gateway.target, 1n));
      await send(gateway.fund(1n));

      await expect(
        gateway.connect(user).unpause()
      ).to.be.revertedWithCustomError(gateway, "OwnableUnauthorizedAccount");
    } finally {
      await send(gateway.unpause());
    }

    expect(await gateway.paused()).to.equal(false);
  });

  describe("Receiver checks with real TIP-403 policies", function () {
    const TIP20_FACTORY = "0x20Fc000000000000000000000000000000000000";
    const TIP403_REGISTRY = "0x403c000000000000000000000000000000000000";
    const BLACKLIST = 1;
    const POLICY_TOKEN_ID = 3;

    let token: any;
    let registry: any;
    let policyId: bigint;
    let blocked: string;
    let holdingReceiver: any;

    before(async function () {
      [, , , holdingReceiver] = await ethers.getSigners();
      blocked = ethers.Wallet.createRandom().address;

      // A TIP-20 of our own, so its transfer policy can be changed
      const factory = new ethers.Contract(
        TIP20_FACTORY,
        [
          "function createToken(string name, string symbol, string currency, address quoteToken, address admin, bytes32 salt) returns (address)",
        ],
        owner
      );
      const salt = ethers.hexlify(ethers.randomBytes(32));
      const args = ["Bridge Test USD", "BTUSD", "USD", PATH_USD, owner.address, salt];
      const tokenAddress = await factory.createToken.staticCall(...args);
      await send(factory.createToken(...args));

      token = new ethers.Contract(
        tokenAddress,
        [
          "function grantRole(bytes32 role, address account)",
          "function mint(address to, uint256 amount)",
          "function changeTransferPolicyId(uint64 newPolicyId)",
          "function balanceOf(address account) view returns (uint256)",
        ],
        owner
      );
      await send(token.grantRole(ethers.id("ISSUER_ROLE"), owner.address));
      await send(token.mint(nativeTokenWallet.target, 1_000_000n));

      registry = new ethers.Contract(
        TIP403_REGISTRY,
        [
          "function createPolicy(address admin, uint8 policyType) returns (uint64)",
          "function modifyPolicyBlacklist(uint64 policyId, address account, bool restricted)",
          "function setReceivePolicy(uint64 senderPolicyId, uint64 tokenFilterId, address recoveryAuthority)",
        ],
        owner
      );
      policyId = await registry.createPolicy.staticCall(owner.address, BLACKLIST);
      await send(registry.createPolicy(owner.address, BLACKLIST));
      await send(registry.modifyPolicyBlacklist(policyId, blocked, true));
      await send(token.changeTransferPolicyId(policyId));

      await send(
        gateway.registerToken(tokenAddress, POLICY_TOKEN_ID, "Bridge Test USD", "BTUSD")
      );

      // Rejects every sender: transfers to this account would be held at ReceivePolicyGuard
      await send(
        registry.connect(holdingReceiver).setReceivePolicy(0, 1, ethers.ZeroAddress)
      );
    });

    it("Should allow a receiver that the policy does not block", async () => {
      expect(await gateway.isReceiverAllowed(POLICY_TOKEN_ID, user.address)).to.equal(
        true
      );
    });

    it("Should reject a blacklisted receiver and revert a deposit to it", async () => {
      expect(await gateway.isReceiverAllowed(POLICY_TOKEN_ID, blocked)).to.equal(false);

      const data = await depositData(0n, [
        [user.address, 10n, POLICY_TOKEN_ID],
        [blocked, 10n, POLICY_TOKEN_ID],
      ]);
      await expect(gateway.deposit(SIGNATURE, SIGNATURE, data))
        .to.be.revertedWithCustomError(nativeTokenWallet, "ReceiverNotAllowed")
        .withArgs(blocked, POLICY_TOKEN_ID);
    });

    it("Should reject a receiver whose receive policy would hold the transfer", async () => {
      expect(
        await gateway.isReceiverAllowed(POLICY_TOKEN_ID, holdingReceiver.address)
      ).to.equal(false);
      expect(
        await gateway.isReceiverAllowed(CURRENCY_TOKEN_ID, holdingReceiver.address)
      ).to.equal(false);

      const data = await depositData(0n, [
        [holdingReceiver.address, 10n, CURRENCY_TOKEN_ID],
      ]);
      await expect(gateway.deposit(SIGNATURE, SIGNATURE, data))
        .to.be.revertedWithCustomError(nativeTokenWallet, "ReceiverNotAllowed")
        .withArgs(holdingReceiver.address, CURRENCY_TOKEN_ID);
    });

    it("Should reject Tempo protocol addresses", async () => {
      for (const address of [
        "0xB10C000000000000000000000000000000000000", // ReceivePolicyGuard
        "0xfeEC000000000000000000000000000000000000", // FeeManager
        "0xDEc0000000000000000000000000000000000000", // Stablecoin DEX
        "0x4d50500000000000000000000000000000000000", // TIP20ChannelReserve
        "0x403c000000000000000000000000000000000000", // TIP-403 registry
        "0xfDC0000000000000000000000000000000000000", // address registry
        "0x4E4F4E4345000000000000000000000000000000", // nonce precompile
        "0xAAAAAAAA00000000000000000000000000000000", // account keychain
        "0x20Fc000000000000000000000000000000000000", // TIP-20 factory
        PATH_USD,
        nativeTokenWallet.target,
      ]) {
        expect(
          await gateway.isReceiverAllowed(CURRENCY_TOKEN_ID, address),
          address
        ).to.equal(false);
      }
    });

    it("Should reject every receiver while the policy blocks the wallet", async () => {
      await send(registry.modifyPolicyBlacklist(policyId, nativeTokenWallet.target, true));
      try {
        expect(
          await gateway.isReceiverAllowed(POLICY_TOKEN_ID, user.address)
        ).to.equal(false);
      } finally {
        await send(
          registry.modifyPolicyBlacklist(policyId, nativeTokenWallet.target, false)
        );
      }
    });

    it("Should pay an allowed receiver", async () => {
      const receiver = ethers.Wallet.createRandom().address;
      const data = await depositData(0n, [[receiver, 10n, POLICY_TOKEN_ID]]);

      await send(gateway.deposit(SIGNATURE, SIGNATURE, data));

      expect(await token.balanceOf(receiver)).to.equal(10n);
    });
  });
});
