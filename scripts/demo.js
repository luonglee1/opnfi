/**
 * End-to-end OPNfi walkthrough (runs on the in-process Hardhat network):
 *   1. Alice deposits tUSD -> SY (yield-bearing)
 *   2. Alice splits SY -> PT + YT
 *   3. Alice seeds a PT/SY pool with PT at a discount
 *   4. Bob buys PT (locks a fixed yield)
 *   5. Time advances to maturity
 *   6. Holders redeem PT (principal) and YT (yield)
 *
 * Run: npm run demo
 */
const { ethers } = require("hardhat");

const ONE = 10n ** 18n;
const DAY = 24n * 60n * 60n;

const MAX_DEADLINE = 2n ** 48n;
const fmt = (x) => ethers.formatUnits(x, 18);

async function main() {
  const [alice, bob] = await ethers.getSigners();
  const DURATION = 90n * DAY;

  const usd = await (await ethers.getContractFactory("MockERC20"))
    .deploy("OPN Test USD", "tUSD", 18);
  const sy = await (await ethers.getContractFactory("SYToken"))
    .deploy(await usd.getAddress(), 1200n); // 12% APR source
  const ytz = await (await ethers.getContractFactory("YieldTokenization"))
    .deploy(await sy.getAddress(), Number(DURATION));
  const pt = await ethers.getContractAt("PrincipalToken", await ytz.PT());
  const yt = await ethers.getContractAt("YieldToken", await ytz.YT());
  const amm = await (await ethers.getContractFactory("PtAmm"))
    .deploy(await pt.getAddress(), await sy.getAddress(), 30n);

  console.log("=== 1. Alice deposits 10,000 tUSD into SY ===");
  await usd.mint(alice.address, 10_000n * ONE);
  await usd.approve(await sy.getAddress(), 10_000n * ONE);
  await sy.deposit(alice.address, 10_000n * ONE);
  const syBal = await sy.balanceOf(alice.address);
  console.log("Alice SY:", fmt(syBal));

  console.log("\n=== 2. Alice splits SY into PT + YT ===");
  await sy.approve(await ytz.getAddress(), syBal);
  await ytz.split(syBal);
  console.log("Alice PT:", fmt(await pt.balanceOf(alice.address)));
  console.log("Alice YT:", fmt(await yt.balanceOf(alice.address)));

  console.log("\n=== 3. Alice seeds PT/SY pool (PT at ~0.97 SY) ===");
  await usd.mint(alice.address, 10_000n * ONE);
  await usd.approve(await sy.getAddress(), 10_000n * ONE);
  await sy.deposit(alice.address, 10_000n * ONE);

  const ptLiq = 5_000n * ONE;
  const syLiq = 4_850n * ONE; // PT priced below par => positive fixed rate
  await pt.approve(await amm.getAddress(), ptLiq);
  await sy.approve(await amm.getAddress(), syLiq);
  await amm.addLiquidity(ptLiq, syLiq, MAX_DEADLINE);
  const [rPt, rSy] = await amm.getReserves();
  console.log(`Pool reserves: PT=${fmt(rPt)} SY=${fmt(rSy)}`);
  const ptPrice = (rSy * ONE) / rPt;
  console.log("PT spot price (SY per PT):", fmt(ptPrice));
  console.log("Implied fixed rate (bps):", (await ytz.impliedFixedRateBps(ptPrice)).toString());

  console.log("\n=== 4. Bob buys PT with 1,000 SY (locks fixed yield) ===");
  await usd.mint(bob.address, 1_000n * ONE);
  await usd.connect(bob).approve(await sy.getAddress(), 1_000n * ONE);
  await sy.connect(bob).deposit(bob.address, 1_000n * ONE);
  const bobSy = await sy.balanceOf(bob.address);
  await sy.connect(bob).approve(await amm.getAddress(), bobSy);
  const ptOut = await amm.connect(bob).swap.staticCall(false, bobSy, 0n, MAX_DEADLINE);
  await amm.connect(bob).swap(false, bobSy, 0n, MAX_DEADLINE);
  console.log(`Bob spent ${fmt(bobSy)} SY -> received ${fmt(ptOut)} PT`);
  console.log(`Bob's PT redeems ~${fmt(ptOut)} of principal at maturity (fixed gain).`);

  console.log("\n=== 5. Fast-forward to maturity ===");
  await ethers.provider.send("evm_increaseTime", [Number(DURATION)]);
  await ethers.provider.send("evm_mine", []);
  // Back the accrued yield with real underlying (a real strategy earns this).
  await usd.mint(await sy.getAddress(), 5_000n * ONE);
  await ytz.checkMaturity();
  console.log("Matured. Maturity rate:", fmt(await ytz.maturityRate()));

  console.log("\n=== 6. Bob redeems PT for principal ===");
  const bobPt = await pt.balanceOf(bob.address);
  const syFromPt = await ytz.connect(bob).redeemPT.staticCall(bobPt);
  await ytz.connect(bob).redeemPT(bobPt);
  console.log(`Bob redeemed ${fmt(bobPt)} PT -> ${fmt(syFromPt)} SY`);

  console.log("\n=== 6b. Alice redeems remaining YT for accrued yield ===");
  const aliceYt = await yt.balanceOf(alice.address);
  const syFromYt = await ytz.redeemYT.staticCall(aliceYt);
  await ytz.redeemYT(aliceYt);
  console.log(`Alice redeemed ${fmt(aliceYt)} YT -> ${fmt(syFromYt)} SY (pure yield)`);

  console.log("\nDemo complete. PT = fixed rate, YT = leveraged yield, AMM = price discovery.");
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
