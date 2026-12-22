import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import "@openzeppelin/hardhat-upgrades";
import * as dotenv from "dotenv";

dotenv.config();

const config: HardhatUserConfig = {
  solidity: "0.8.24",
};

// Prefunded development accounts of the local Tempo node (ghcr.io/tempoxyz/tempo-localnet)
const tempoLocalMnemonic =
  "test test test test test test test test test test test junk";

module.exports = {
  networks: {
    hardhat: {},
    amoy: {
      url: process.env.AMOY_RPC_URL || "https://rpc-amoy.polygon.technology",
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
    },
    tempoLocal: {
      url: process.env.TEMPO_LOCAL_RPC_URL || "http://127.0.0.1:8545",
      chainId: 1337,
      accounts: { mnemonic: tempoLocalMnemonic, count: 10 },
    },
    moderato: {
      url:
        process.env.TEMPO_MODERATO_RPC_URL || "https://rpc.moderato.tempo.xyz",
      chainId: 42431,
      accounts: process.env.TEMPO_MODERATO_PRIVATE_KEYS
        ? process.env.TEMPO_MODERATO_PRIVATE_KEYS.split(",")
        : [],
    },
  },
  solidity: {
    version: "0.8.24",
    evmVersion: "paris",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
};

export default config;
