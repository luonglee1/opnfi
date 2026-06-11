const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

const ONE = 10n ** 18n;

// Term length for the demo market (90 days). Adjust for production markets.
const DURATION_DAYS = 90n;
const DAY = 24n * 60n * 60n;
const SY_APR_BPS = 1000n; // 10% nominal yield source
const AMM_FEE_BPS = 30n;  // 0.30% swap fee
const AMP_START = 10n;    // low amp far from maturity (more curvature, wider spread)
const AMP_END = 2000n;    // high amp near maturity (flat curve, tight 1:1 pricing)

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Network:", network.name);
  console.log("Deployer:", deployer.address);

  // 1. Underlying asset (on a live deploy, point SY at a real yield-bearing asset)
  const MockERC20 = await ethers.getContractFactory("MockERC20");
  const usd = await MockERC20.deploy("OPN Test USD", "tUSD", 18);
  await usd.waitForDeployment();
  console.log("tUSD:", await usd.getAddress());

  // 2. Standardized Yield wrapper
  const SYToken = await ethers.getContractFactory("SYToken");
  const sy = await SYToken.deploy(await usd.getAddress(), SY_APR_BPS);
  await sy.waitForDeployment();
  console.log("SY-USD:", await sy.getAddress());

  // 3. Yield tokenization market (mints PT + YT)
  const YieldTokenization = await ethers.getContractFactory("YieldTokenization");
  const ytz = await YieldTokenization.deploy(
    await sy.getAddress(),
    Number(DURATION_DAYS * DAY)
  );
  await ytz.waitForDeployment();
  console.log("YieldTokenization:", await ytz.getAddress());
  console.log("  PT:", await ytz.PT());
  console.log("  YT:", await ytz.YT());
  console.log("  maturity:", (await ytz.maturity()).toString());

  // 4. PT/SY AMM
  const PtAmm = await ethers.getContractFactory("PtAmm");
  const amm = await PtAmm.deploy(await ytz.PT(), await sy.getAddress(), AMM_FEE_BPS);
  await amm.waitForDeployment();
  console.log("PtAmm:", await amm.getAddress());

  // 5. PT-aware AMM v2 (time-decaying StableSwap curve)
  const maturity = await ytz.maturity();
  const PtAmmV2 = await ethers.getContractFactory("PtAmmV2");
  const ammV2 = await PtAmmV2.deploy(
    await ytz.PT(),
    await sy.getAddress(),
    AMM_FEE_BPS,
    maturity,
    AMP_START,
    AMP_END
  );
  await ammV2.waitForDeployment();
  console.log("PtAmmV2:", await ammV2.getAddress());

  // 6. Router (single-tx flows)
  const Router = await ethers.getContractFactory("Router");
  const router = await Router.deploy();
  await router.waitForDeployment();
  console.log("Router:", await router.getAddress());

  // Collect deployed addresses
  const addresses = {
    tUSD: await usd.getAddress(),
    SY: await sy.getAddress(),
    YieldTokenization: await ytz.getAddress(),
    PT: await ytz.PT(),
    YT: await ytz.YT(),
    PtAmm: await amm.getAddress(),
    PtAmmV2: await ammV2.getAddress(),
    Router: await router.getAddress(),
  };

  // Write a deployments JSON keyed by chainId (handy for scripts/CI)
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const deploymentsDir = path.join(__dirname, "..", "deployments");
  fs.mkdirSync(deploymentsDir, { recursive: true });
  fs.writeFileSync(
    path.join(deploymentsDir, `${network.name}-${chainId}.json`),
    JSON.stringify({ network: network.name, chainId, addresses }, null, 2)
  );

  // Also patch the frontend address book so the UI is wired automatically
  writeFrontendAddresses(chainId, addresses);

  console.log("\nDeployment complete.");
  console.log(`Addresses written to deployments/${network.name}-${chainId}.json`);
  console.log("Frontend address book updated for chainId", chainId);
}

/**
 * Rewrites the matching `*_ADDRESSES` constant in the frontend address config.
 * chainId 984 -> OPN_TESTNET_ADDRESSES, 31337 -> LOCALHOST_ADDRESSES.
 */
function writeFrontendAddresses(chainId, addresses) {
  const file = path.join(
    __dirname,
    "..",
    "frontend",
    "src",
    "config",
    "addresses.ts"
  );
  if (!fs.existsSync(file)) {
    console.warn("Frontend addresses.ts not found, skipping UI wiring.");
    return;
  }
  const constName =
    chainId === 984
      ? "OPN_TESTNET_ADDRESSES"
      : chainId === 31337
      ? "LOCALHOST_ADDRESSES"
      : null;
  if (!constName) {
    console.warn(`No frontend address slot for chainId ${chainId}, skipping.`);
    return;
  }

  const order = [
    "tUSD",
    "SY",
    "YieldTokenization",
    "PT",
    "YT",
    "PtAmm",
    "PtAmmV2",
    "Router",
  ];
  const body = order
    .map((k) => `  ${k}: "${addresses[k]}",`)
    .join("\n");
  const block = `export const ${constName}: ContractAddresses = {\n${body}\n};`;

  let src = fs.readFileSync(file, "utf8");
  const re = new RegExp(
    `export const ${constName}: ContractAddresses = \\{[\\s\\S]*?\\};`
  );
  if (!re.test(src)) {
    console.warn(`Could not locate ${constName} block in addresses.ts.`);
    return;
  }
  src = src.replace(re, block);
  fs.writeFileSync(file, src);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
