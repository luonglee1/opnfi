// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title PtAmmV2 - PT/SY AMM with a time-decaying StableSwap curve
/// @notice PT-aware liquidity venue. Unlike a plain x*y=k pool, the curve here
///         flattens toward a 1:1 (constant-sum) shape as maturity approaches.
///         This matches PT's economics — PT converges to par (1 SY) at maturity —
///         so LPs suffer far less impermanent loss near expiry and traders get
///         tighter pricing.
/// @dev Uses Curve's StableSwap invariant for 2 equal-decimal tokens (both 18d):
///        A·n^n·Σx + D = A·D·n^n + D^(n+1)/(n^n·Πx)
///      The amplification coefficient A grows linearly from `ampStart` (at pool
///      genesis / far from maturity) to `ampEnd` (at maturity). Higher A => flatter
///      curve => prices pinned closer to 1:1. After maturity A is held at `ampEnd`.
contract PtAmmV2 is ERC20, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 private constant N = 2;
    uint256 private constant MIN_LIQUIDITY = 1e3;
    uint256 private constant A_PRECISION = 1; // A is a plain integer here

    IERC20 public immutable pt;
    IERC20 public immutable sy;
    uint256 public immutable feeBps;

    uint256 public immutable maturity;
    uint256 public immutable termStart;
    uint256 public immutable ampStart; // amplification far from maturity (more curvature)
    uint256 public immutable ampEnd;   // amplification at/after maturity (flat, ~1:1)

    uint256 public reservePt;
    uint256 public reserveSy;

    event LiquidityAdded(address indexed provider, uint256 ptIn, uint256 syIn, uint256 lpMinted);
    event LiquidityRemoved(address indexed provider, uint256 ptOut, uint256 syOut, uint256 lpBurned);
    event Swap(address indexed trader, bool ptIn, uint256 amountIn, uint256 amountOut);

    modifier ensure(uint256 deadline) {
        require(block.timestamp <= deadline, "AMM2: expired");
        _;
    }

    constructor(
        address pt_,
        address sy_,
        uint256 feeBps_,
        uint256 maturity_,
        uint256 ampStart_,
        uint256 ampEnd_
    ) ERC20("OPNfi PT/SY LP v2", "OPNfi-LP2") {
        require(pt_ != address(0) && sy_ != address(0), "AMM2: zero token");
        require(feeBps_ < 1000, "AMM2: fee too high");
        require(maturity_ > block.timestamp, "AMM2: bad maturity");
        require(ampStart_ > 0 && ampEnd_ >= ampStart_, "AMM2: bad amp");
        pt = IERC20(pt_);
        sy = IERC20(sy_);
        feeBps = feeBps_;
        maturity = maturity_;
        termStart = block.timestamp;
        ampStart = ampStart_;
        ampEnd = ampEnd_;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Amplification (time-decaying)
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Current amplification coefficient. Grows linearly ampStart→ampEnd
    ///         as the term elapses; pinned at ampEnd at/after maturity.
    function amp() public view returns (uint256) {
        if (block.timestamp >= maturity) return ampEnd;
        uint256 elapsed = block.timestamp - termStart;
        uint256 term = maturity - termStart;
        return ampStart + ((ampEnd - ampStart) * elapsed) / term;
    }

    function getReserves() external view returns (uint256, uint256) {
        return (reservePt, reserveSy);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // StableSwap math (Curve invariant, N=2)
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Compute the invariant D for balances (x0, x1) at amplification A.
    function _getD(uint256 x0, uint256 x1, uint256 A) internal pure returns (uint256) {
        uint256 s = x0 + x1;
        if (s == 0) return 0;
        uint256 d = s;
        uint256 ann = A * N; // A * n
        for (uint256 i = 0; i < 255; i++) {
            // D_P = D^(n+1) / (n^n * prod(x))
            uint256 dP = d;
            dP = (dP * d) / (x0 * N);
            dP = (dP * d) / (x1 * N);
            uint256 dPrev = d;
            d = ((ann * s + dP * N) * d) / ((ann - 1) * d + (N + 1) * dP);
            if (d > dPrev) {
                if (d - dPrev <= 1) break;
            } else {
                if (dPrev - d <= 1) break;
            }
        }
        return d;
    }

    /// @dev Given new balance `x` of the input coin, solve for the output coin
    ///      balance `y` that preserves the invariant D at amplification A.
    function _getY(uint256 x, uint256 d, uint256 A) internal pure returns (uint256) {
        uint256 ann = A * N;
        // c = D^(n+1) / (n^n * x * ann)   ;  b = x + D/ann
        uint256 c = d;
        c = (c * d) / (x * N);
        c = (c * d) / (ann * N);
        uint256 b = x + d / ann;

        uint256 y = d;
        for (uint256 i = 0; i < 255; i++) {
            uint256 yPrev = y;
            // y = (y^2 + c) / (2y + b - D)
            y = (y * y + c) / (2 * y + b - d);
            if (y > yPrev) {
                if (y - yPrev <= 1) break;
            } else {
                if (yPrev - y <= 1) break;
            }
        }
        return y;
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Liquidity
    // ─────────────────────────────────────────────────────────────────────────

    /// @notice Add liquidity. LP minted on the change in invariant D.
    function addLiquidity(uint256 ptAmount, uint256 syAmount, uint256 deadline)
        external
        nonReentrant
        ensure(deadline)
        returns (uint256 lpMinted)
    {
        require(ptAmount > 0 && syAmount > 0, "AMM2: zero amount");
        uint256 A = amp();
        uint256 supply = totalSupply();

        uint256 d0 = supply == 0 ? 0 : _getD(reservePt, reserveSy, A);
        uint256 d1 = _getD(reservePt + ptAmount, reserveSy + syAmount, A);
        require(d1 > d0, "AMM2: no D growth");

        if (supply == 0) {
            lpMinted = d1;
            require(lpMinted > MIN_LIQUIDITY, "AMM2: low liquidity");
            lpMinted -= MIN_LIQUIDITY;
            _mint(address(0xdead), MIN_LIQUIDITY);
        } else {
            lpMinted = (supply * (d1 - d0)) / d0;
        }
        require(lpMinted > 0, "AMM2: zero LP");

        pt.safeTransferFrom(msg.sender, address(this), ptAmount);
        sy.safeTransferFrom(msg.sender, address(this), syAmount);
        reservePt += ptAmount;
        reserveSy += syAmount;

        _mint(msg.sender, lpMinted);
        emit LiquidityAdded(msg.sender, ptAmount, syAmount, lpMinted);
    }

    /// @notice Burn LP and withdraw proportional reserves.
    function removeLiquidity(uint256 lpAmount)
        external
        nonReentrant
        returns (uint256 ptOut, uint256 syOut)
    {
        require(lpAmount > 0, "AMM2: zero LP");
        uint256 supply = totalSupply();
        ptOut = (lpAmount * reservePt) / supply;
        syOut = (lpAmount * reserveSy) / supply;
        require(ptOut > 0 && syOut > 0, "AMM2: zero out");

        _burn(msg.sender, lpAmount);
        reservePt -= ptOut;
        reserveSy -= syOut;
        pt.safeTransfer(msg.sender, ptOut);
        sy.safeTransfer(msg.sender, syOut);
        emit LiquidityRemoved(msg.sender, ptOut, syOut, lpAmount);
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Swapping
    // ─────────────────────────────────────────────────────────────────────────

    /// @dev Output for a given input, fee applied to the input amount.
    function _amountOut(bool ptIn, uint256 amountIn, uint256 A) internal view returns (uint256) {
        (uint256 reserveIn, uint256 reserveOut) = ptIn
            ? (reservePt, reserveSy)
            : (reserveSy, reservePt);
        uint256 d = _getD(reservePt, reserveSy, A);
        uint256 amountInWithFee = (amountIn * (10_000 - feeBps)) / 10_000;
        uint256 newIn = reserveIn + amountInWithFee;
        uint256 newOut = _getY(newIn, d, A);
        // -1 to guard against rounding in the pool's favor.
        return reserveOut - newOut - 1;
    }

    /// @notice Quote output for a given input without mutating state.
    function quote(bool ptIn, uint256 amountIn) external view returns (uint256) {
        return _amountOut(ptIn, amountIn, amp());
    }

    /// @notice Swap PT->SY or SY->PT. `minOut` guards slippage, `deadline` guards time.
    function swap(bool ptIn, uint256 amountIn, uint256 minOut, uint256 deadline)
        external
        nonReentrant
        ensure(deadline)
        returns (uint256 amountOut)
    {
        require(amountIn > 0, "AMM2: zero in");
        amountOut = _amountOut(ptIn, amountIn, amp());
        require(amountOut >= minOut, "AMM2: slippage");

        if (ptIn) {
            pt.safeTransferFrom(msg.sender, address(this), amountIn);
            sy.safeTransfer(msg.sender, amountOut);
            reservePt += amountIn;
            reserveSy -= amountOut;
        } else {
            sy.safeTransferFrom(msg.sender, address(this), amountIn);
            pt.safeTransfer(msg.sender, amountOut);
            reserveSy += amountIn;
            reservePt -= amountOut;
        }
        emit Swap(msg.sender, ptIn, amountIn, amountOut);
    }

    /// @notice Seconds until maturity (0 once matured).
    function timeToExpiry() external view returns (uint256) {
        return block.timestamp >= maturity ? 0 : maturity - block.timestamp;
    }
}
