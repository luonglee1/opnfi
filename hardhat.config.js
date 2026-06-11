require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

/**
 * OPN Chain is 100% EVM-compatible (Solidity 0.8.30, Pectra-ready).
 * For local compile/test we target "cancun" for maximum tooling support.
 * When deploying to OPN Chain you can bump evmVersion to "prague" (Pectra).
 */
module.exports = {
  solidity: {
    version: "0.8.30",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "cancun",
    },
  },
  networks: {
    hardhat: { chainId: 31337 },
    opnTestnet: {
      url: process.env.OPN_TESTNET_RPC || "https://testnet-rpc.iopn.tech",
      chainId: 984,
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : [],
      gasPrice: 7000000000, // 7 gwei
      timeout: 60000,
    },
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts",
  },
  // Contract verification on the OPN Blockscout explorer (no real API key needed).
  etherscan: {
    apiKey: {
      opnTestnet: "blockscout", // Blockscout ignores the key value
    },
    customChains: [
      {
        network: "opnTestnet",
        chainId: 984,
        urls: {
          apiURL: "https://testnet.iopn.tech/api",
          browserURL: "https://testnet.iopn.tech",
        },
      },
    ],
  },
  sourcify: {
    enabled: false,
  },
};
