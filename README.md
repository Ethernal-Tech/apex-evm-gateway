# Apex EVM Gateway

Gateway contracts deployed on the EVM chains connected to the Apex bridge.

## Tempo branch (`feat/skyline-tempo`)

This branch holds the Gateway variant for Tempo, an EVM chain with no native coin: fees are paid in USD stablecoins (TIP-20 tokens) and any call with `value > 0` is rejected. On Tempo:

- the bridge currency is a TIP-20 stablecoin, held lock/unlock in `NativeTokenWallet`. Its address is set once in `NativeTokenWallet.initialize(address)` and read through `Gateway.currencyToken()`;
- `withdraw` is not payable. The sender approves two contracts: the Gateway for the currency (fee + currency amounts + operation fee), which it pulls with `transferFrom`, and `NativeTokenWallet` for lock/unlock and mint/burn token amounts, as on other chains;
- `fund(uint256)` replaces sending native coin to the Gateway;
- the owner (bridge admin) can `pause` and `unpause` the Gateway; while paused, `withdraw` and `deposit` revert and `fund` keeps working.
- mint/burn tokens are ERC20s created by `TokenFactory`. Their decimals are set in the constructor of the `MyToken` implementation (`MyToken(6)` on Tempo, where the bridge handles all amounts with 6 decimals), so all tokens of one factory share them;
- `deposit` reverts with `ReceiverNotAllowed` if a receiver could not be credited: the zero address, the wallet itself, TIP-20 token addresses and other Tempo precompiles (any address whose code is `0xef`), a receiver or wallet that the token's TIP-403 policy blocks, an unregistered virtual address, any virtual address for a token that is not TIP-20 (only TIP-20 tokens forward to the master address), or a receiver whose receive policy would hold the transfer at ReceivePolicyGuard. `Gateway.isReceiverAllowed(tokenId, receiver)` runs the same checks (and returns false while paused, or for any token while the TIP-20 currency's policy blocks the wallet as sender, since every batch pays the relayer fee in the currency from the wallet), so the oracles can refund such requests before they are batched.

Tempo gets freshly deployed proxies. This branch is never used to upgrade proxies on other chains, which stay on `feat/skyline`.

### Sync with `feat/skyline`

Most contracts are shared with `feat/skyline` (`BLSVerifier`, `Validators`, `NativeTokenPredicate`, `Utils`, the interfaces).

- **When:** every PR merged into `feat/skyline` that touches shared contracts is merged into `feat/skyline-tempo` within one week. Security fixes are merged the same day.
- **Check:** the Tempo tests below pass after each sync merge.
- **Audits:** every audit covers both branches.
- **Release:** no Tempo release while `feat/skyline` has shared-contract commits that are not merged into this branch.

The Solidity compiler is pinned to `0.8.24` in `hardhat.config.ts`.

### Tests

```shell
npx hardhat test                    # Hardhat network, all contracts (incl. upgrade-safety checks)
```

The Hardhat suite relies on Hardhat-only RPC methods (`evm_snapshot`, `hardhat_setCode`), which a real Tempo node does not have. The `test-tempo/` suite runs on a real Tempo node instead, with the TIP-20 tokens pathUSD (currency) and AlphaUSD (lock/unlock token):

```shell
docker run -d --name tempo-localnet -p 127.0.0.1:8545:8545 \
  ghcr.io/tempoxyz/tempo-localnet:1.19.0@sha256:cbcfc18063d1031d4e0344177d6869f647f748c2eaea165f925ea1c798cac491 \
  --block-time 500ms
# wait until `docker inspect --format '{{.State.Health.Status}}' tempo-localnet` is "healthy" (~12 s)

REPORT_GAS=true npx hardhat test --network tempoLocal test-tempo/*.ts test/BLSVerifier.test.ts
```

- `TEMPO_LOCAL_RPC_URL` overrides the local node URL (default `http://127.0.0.1:8545`).
- CI (`.github/workflows/tempo-test.yml`) runs the same suite on the local node; it never uses a public testnet.
- On Moderato (chain ID 42431), set `TEMPO_MODERATO_PRIVATE_KEYS` to two comma-separated keys funded with the testnet faucet (`tempo_fundAddress`) and run with `--network moderato`.
- The local node activates every Tempo network upgrade from genesis, so a green local run does not prove compatibility with mainnet. Run the suite on Moderato before each mainnet network upgrade, and bump the pinned image with it.
- Before upgrading a deployed proxy, compare storage layouts with `upgrades.validateUpgrade` against the deployed implementation; `test/UpgradeSafety.test.ts` only checks that each implementation is upgrade safe on its own.
