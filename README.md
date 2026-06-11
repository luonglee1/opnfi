# OPNfi — Yield Tokenization & Fixed-Rate Money Market for OPN Chain

OPNfi turns any yield-bearing position on OPN Chain into two tradable building
blocks — a **fixed-rate Principal Token (PT)** and a **leveraged Yield Token
(YT)** — and gives them a dedicated **PT/SY AMM** for price discovery and
liquidity.

Built for the **OPN Chain Builder's Programme — Season 1**
(*Permissionless financial protocols and open-access money systems*). It is a
**financial primitive** other teams build on top of, while also shipping a
yield product, a liquidity tool, and a purpose-built AMM in one stack.

> **🔗 Live demo:** https://opnfi.vercel.app — connect a wallet on OPN Testnet (chainId 984) and try it.
> **📜 Contracts:** all 8 deployed and source-verified on the [OPN explorer](#deployed-contracts-opn-testnet--chainid-984).

## Why it matters for OPN Chain

A new chain needs a base interest-rate market. OPNfi provides it permissionlessly:

- **Fixed-rate lending/borrowing** — buy PT at a discount, redeem 1:1 at maturity.
- **Yield speculation/hedging** — YT isolates and trades the yield stream.
- **Liquidity** — the PT/SY pool bootstraps depth and earns LPs swap fees.
- **Composability** — PT, YT and SY are plain ERC-20s any protocol can integrate.

## Architecture

```
 tUSD (underlying)
   │ deposit
   ▼
 SYToken ............... Standardized Yield wrapper, monotonic exchange rate   [yield product]
   │ split (1 SY → 1 PT + 1 YT)
   ▼
 YieldTokenization ..... fixed-rate primitive (split / merge / redeem)         [financial primitive]
   ├── PrincipalToken (PT) → redeems principal at maturity (fixed rate)
   └── YieldToken (YT)     → redeems accrued yield at maturity
   │
   ├── PtAmm ............. x*y=k pool for PT/SY with LP token + fees           [AMM v1]
   └── PtAmmV2 .......... StableSwap curve, amp grows over time toward maturity [AMM v2]
   │
   ▼
 Router ................ single-tx wrappers (depositAndSplit, mergeAndRedeem,  [UX layer]
                          depositAndBuyPT, depositAndAddLiquidity)
```

### Contracts
| Contract | Role |
|---|---|
| `SYToken.sol` | Wraps an underlying asset; exposes a monotonically increasing exchange rate that encodes accrued yield. |
| `YieldTokenization.sol` | Splits SY into PT + YT, supports merge before maturity, and principal/yield redemption after maturity. |
| `tokens/PrincipalToken.sol` | ERC-20 PT, mint/burn gated to the market. |
| `tokens/YieldToken.sol` | ERC-20 YT, mint/burn gated to the market. |
| `PtAmm.sol` | Constant-product PT/SY AMM with LP shares and configurable fee. |
| `PtAmmV2.sol` | StableSwap PT/SY AMM. Amplification grows linearly toward maturity, flattening the curve to ~1:1 as PT converges to par — reducing LP impermanent loss. |
| `Router.sol` | Stateless single-tx router: `depositAndSplit`, `mergeAndRedeem`, `depositAndBuyPT`, `depositAndAddLiquidity`. |
| `mocks/MockERC20.sol` | Faucet token for tests/testnet. |

## How the fixed rate works

PT converges to par (1 unit of principal) at maturity. Buying PT below par locks
a fixed return: `fixedRate ≈ (1 − ptPrice) / ptPrice` annualized over the term.
`YieldTokenization.impliedFixedRateBps(ptPrice)` returns this as bps for UIs.

At maturity the SY exchange rate is snapshotted. Principal and yield split as:
- `PT → principal = PT × initialRate / maturityRate` (in SY shares)
- `YT → yield = YT × (1 − initialRate / maturityRate)` (in SY shares)
- `PT + YT` always reconstructs the original SY position.

## How PtAmmV2 works

PtAmmV2 uses the **StableSwap invariant** (Curve-style, N=2) with a
time-dependent amplification coefficient `A`:

```
A(t) = ampStart + (ampEnd − ampStart) × elapsed / term
```

- Far from maturity → low `A` → more curvature → wider spread between PT and SY
- Near maturity → high `A` → nearly constant-sum → PT ≈ SY → tighter prices, lower LP IL

Recommended params: `ampStart = 10`, `ampEnd = 2000` for a 90-day term.

## Quick start

```bash
npm install
npm run compile
npm test        # 29 tests across all contracts
npm run demo    # end-to-end walkthrough on the local network
```

### Deploy to OPN Chain testnet

```bash
copy .env.example .env   # set PRIVATE_KEY
npm run deploy:testnet
```

`deploy.js` writes a record to `deployments/<network>-<chainId>.json` and
**automatically patches the frontend address book**
(`frontend/src/config/addresses.ts`) for chainId `984` (OPN testnet) or
`31337` (local hardhat), so the UI is wired up the moment a deploy finishes.

Network config (`hardhat.config.js` → `opnTestnet`):
- RPC: `https://testnet-rpc.iopn.tech`
- Chain ID: `984`
- Native token: `OPN`

## Deployed contracts (OPN Testnet · chainId 984)

All contracts are **deployed and source-verified** on the OPN Blockscout
explorer — click any address to read the verified source.

| Contract | Address | Explorer |
|---|---|---|
| `MockERC20` (tUSD) | `0x2DE25608807F604D9f11A45a7c62bd4a004A7c4F` | [code ↗](https://testnet.iopn.tech/address/0x2DE25608807F604D9f11A45a7c62bd4a004A7c4F#code) |
| `SYToken` (SY-USD) | `0x7a096600613B2738e4DBef2C1C757Ef4C1b57aa8` | [code ↗](https://testnet.iopn.tech/address/0x7a096600613B2738e4DBef2C1C757Ef4C1b57aa8#code) |
| `YieldTokenization` | `0xE097927D32bfD7a0b8c2bd1579290F27Ce597632` | [code ↗](https://testnet.iopn.tech/address/0xE097927D32bfD7a0b8c2bd1579290F27Ce597632#code) |
| `PrincipalToken` (PT) | `0xdD8773Ad4AB764Bf83DB92FD3aFfFEDa16179e4e` | [code ↗](https://testnet.iopn.tech/address/0xdD8773Ad4AB764Bf83DB92FD3aFfFEDa16179e4e#code) |
| `YieldToken` (YT) | `0x5077366Bd0419Fb88472C0818Ae60853e1A217Ad` | [code ↗](https://testnet.iopn.tech/address/0x5077366Bd0419Fb88472C0818Ae60853e1A217Ad#code) |
| `PtAmm` (AMM v1) | `0x28ECe4A9609A128181ac92B7dCB47C3840802587` | [code ↗](https://testnet.iopn.tech/address/0x28ECe4A9609A128181ac92B7dCB47C3840802587#code) |
| `PtAmmV2` (StableSwap) | `0x5e5Ca4E811B912809Cc77407e868Bcb65a5F9d79` | [code ↗](https://testnet.iopn.tech/address/0x5e5Ca4E811B912809Cc77407e868Bcb65a5F9d79#code) |
| `Router` | `0xd4D5340E706B39B2f67084d6B33E9B833ca21B22` | [code ↗](https://testnet.iopn.tech/address/0xd4D5340E706B39B2f67084d6B33E9B833ca21B22#code) |

Verify contracts yourself after a redeploy with:

```bash
npx hardhat verify --network opnTestnet <address> <constructor args...>
```

## Frontend

A Next.js 14 (App Router) + wagmi/viem dApp lives in `frontend/`.

```bash
cd frontend
npm install
npm run dev      # http://localhost:3000
```

Pages:
| Route | What it does |
|---|---|
| `/` | Dashboard — protocol stats (SY rate, APR, maturity countdown, PT spot price, pool TVL) and your balances. |
| `/split` | Deposit & Split tUSD → PT + YT (via Router), Merge PT + YT → SY, and redeem PT/YT after maturity. |
| `/trade` | Buy PT (lock a fixed rate) or sell PT (exit early) on PtAmmV2, with live quotes, implied fixed rate, and slippage control. |
| `/liquidity` | Add liquidity (tUSD + PT via Router) or burn LP to withdraw proportional PT + SY. |

Includes a one-click test-tUSD faucet, ERC-20 approval flows, slippage tolerance,
and live on-chain quote previews. For local dev, run a node
(`npx hardhat node`), deploy against it, then point your wallet at chainId 31337.

## Tech

Solidity `0.8.30`, OpenZeppelin v5, Hardhat. OPN Chain is 100% EVM-compatible
(Pectra-ready), so the stack deploys without modification. For a live deploy,
point `SYToken` at a real yield source instead of the linear-accrual mock.

## Status & roadmap

- [x] SY wrapper, PT/YT tokenization, PT/SY AMM v1 (x*y=k), full test suite, demo
- [x] PtAmmV2 — StableSwap with time-decaying amplification (LP-friendly near maturity)
- [x] Router — single-tx `depositAndSplit`, `mergeAndRedeem`, `depositAndBuyPT`, `depositAndAddLiquidity`
- [x] Security hardening — zero-guards, deadline params, preview view functions, access control tests
- [x] Frontend dApp — Next.js + wagmi UI (dashboard, split, trade, liquidity) with auto-wired addresses
- [x] Deployed + source-verified on OPN testnet (all 8 contracts, see table above)
- [ ] Real yield adapter (lending vault / LST) behind the SY interface

## Security notes

Prototype for the Builder's Programme — **not audited**. The SY mock accrues
yield on a linear schedule and must be backed by real underlying on a live
deploy. Review economic assumptions before any mainnet use.

## License

MIT
