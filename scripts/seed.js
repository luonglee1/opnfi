/**
 * Seed a freshly deployed OPNfi market on OPN testnet so the UI has something to show:
 *   1. mint tUSD to the deployer (faucet)
 *   2. deposit tUSD -> SY
 *   3. split part of the SY -> PT + YT
 *   4. add PT + SY liquidity to PtAmmV2 (PT priced slightly below par => positive fixed rate)
 *
 * Reads addresses from deployments/<network>-<chainId>.json (written by deploy.js).
 * Run: npx hardhat run scripts/seed.js --network opnTestnet
 */
const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

const ONE = 10n ** 18n;
const MAX_DEADLINE = 2n ** 48n;
const fmt = (x) => ethers.formatUnits(x, 18);

async function main() {
  const [me] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  const file = path.join(__dirname, "..", "deployments", `${network.name}-${chainId}.json`);
  if (!fs.existsSync(file)) {
    throw new Error(`No deployment file at ${file}. Run deploy first.`);
  }
  const { addresses: a } = JSON.parse(fs.readFileSync(file));
  console.log("Network:", network.name, "Seeder:", me.address);

  const usd = await ethers.getContractAt("MockERC20", a.tUSD);
  const sy = await ethers.getContractAt("SYToken", a.SY);
  const ytz = await ethers.getContractAt("YieldTokenization", a.YieldTokenization);
  const pt = await ethers.getContractAt("PrincipalToken", a.PT);
  const ammV2 = await ethers.getContractAt("PtAmmV2", a.PtAmmV2);

  // If the pool already holds reserves, don't double-seed.
  const [rPt0, rSy0] = await ammV2.getReserves();
  if (rPt0 > 0n || rSy0 > 0n) {
    console.log(`Pool already seeded: PT=${fmt(rPt0)} SY=${fmt(rSy0)}. Skipping.`);
    return;
  }

  const MINT = 20_000n * ONE;     // faucet 20k tUSD
  const DEPOSIT = 20_000n * ONE;  // wrap all into SY
  const SPLIT = 10_000n * ONE;    // split half into PT + YT
  const PT_LIQ = 5_000n * ONE;    // PT side of the pool
  const SY_LIQ = 4_850n * ONE;    // SY side — PT ~0.97 SY => positive fixed rate

  console.log("\n1. Mint tUSD…");
  await (await usd.mint(me.address, MINT)).wait();
  console.log("   tUSD:", fmt(await usd.balanceOf(me.address)));

  console.log("2. Deposit tUSD -> SY…");
  await (await usd.approve(a.SY, DEPOSIT)).wait();
  await (await sy.deposit(me.address, DEPOSIT)).wait();
  console.log("   SY:", fmt(await sy.balanceOf(me.address)));

  console.log("3. Split SY -> PT + YT…");
  await (await sy.approve(a.YieldTokenization, SPLIT)).wait();
  await (await ytz.split(SPLIT)).wait();
  console.log("   PT:", fmt(await pt.balanceOf(me.address)), " SY left:", fmt(await sy.balanceOf(me.address)));

  console.log("4. Add liquidity to PtAmmV2 (PT ~0.97 SY)…");
  await (await pt.approve(a.PtAmmV2, PT_LIQ)).wait();
  await (await sy.approve(a.PtAmmV2, SY_LIQ)).wait();
  await (await ammV2.addLiquidity(PT_LIQ, SY_LIQ, MAX_DEADLINE)).wait();

  const [rPt, rSy] = await ammV2.getReserves();
  const ptPrice = (rSy * ONE) / rPt;
  console.log(`   Pool reserves: PT=${fmt(rPt)} SY=${fmt(rSy)}`);
  console.log(`   PT spot price: ${fmt(ptPrice)} SY/PT`);
  console.log(`   Implied fixed rate (bps): ${(await ytz.impliedFixedRateBps(ptPrice)).toString()}`);
  console.log(`   LP balance: ${fmt(await ammV2.balanceOf(me.address))}`);

  console.log("\nSeed complete. The /trade and /liquidity pages now have a live market.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
