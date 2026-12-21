import { ethers, upgrades } from "hardhat";

// Checks that the UUPS implementations are upgrade safe (no constructors with state,
// no selfdestruct/delegatecall, storage layout rules). Before upgrading a deployed proxy,
// also run `upgrades.validateUpgrade(<deployed proxy or implementation>, <new factory>)`
// against the deployed version to compare storage layouts.
describe("Upgrade safety", function () {
  const contracts: { name: string; unsafeAllow?: any[] }[] = [
    { name: "Gateway" },
    { name: "NativeTokenWallet" },
    // NativeTokenPredicate inherits the non-upgradeable ReentrancyGuard, whose constructor
    // only sets the guard to "not entered". Behind a proxy the guard starts at 0, which the
    // nonReentrant check also treats as "not entered", so the constructor is not needed.
    { name: "NativeTokenPredicate", unsafeAllow: ["constructor"] },
    { name: "Validators" },
  ];

  for (const { name, unsafeAllow } of contracts) {
    it(`${name} implementation is upgrade safe`, async () => {
      const Factory = await ethers.getContractFactory(name);
      await upgrades.validateImplementation(Factory, {
        kind: "uups",
        unsafeAllow,
      });
    });
  }

  // TokenFactory puts MyToken behind transparent proxies; its decimals are an immutable
  // of the implementation, allowed by its natspec annotation
  it("MyToken implementation is upgrade safe", async () => {
    const Factory = await ethers.getContractFactory("MyToken");
    await upgrades.validateImplementation(Factory, {
      kind: "transparent",
      constructorArgs: [6],
    });
  });
});
