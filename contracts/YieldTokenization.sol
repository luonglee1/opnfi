// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "./interfaces/ISYToken.sol";
import "./tokens/PrincipalToken.sol";
import "./tokens/YieldToken.sol";

/// @title YieldTokenization - splits SY into Principal (PT) + Yield (YT) tokens
/// @notice Core fixed-rate primitive.
///         - Before maturity: deposit SY -> mint equal amounts of PT and YT
///           (1 SY share => 1 PT + 1 YT). PT+YT can be recombined back to SY.
///         - At maturity: the exchange rate is snapshotted. PT redeems the
///           principal portion of SY; YT redeems the yield accrued over the term.
contract YieldTokenization is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 private constant ONE = 1e18;

    ISYToken public immutable SY;
    PrincipalToken public immutable PT;
    YieldToken public immutable YT;

    uint256 public immutable maturity;
    /// @notice SY exchange rate captured when tokenization started (per PT/YT).
    uint256 public immutable initialRate;

    bool public matured;
    /// @notice SY exchange rate snapshotted at maturity.
    uint256 public maturityRate;

    event Split(address indexed user, uint256 syIn, uint256 ptYtOut);
    event Merge(address indexed user, uint256 ptYtIn, uint256 syOut);
    event MaturityReached(uint256 maturityRate);
    event RedeemedPT(address indexed user, uint256 ptIn, uint256 syOut);
    event RedeemedYT(address indexed user, uint256 ytIn, uint256 syOut);

    constructor(address sy_, uint256 duration) {
        require(sy_ != address(0), "YTZ: zero SY");
        require(duration > 0, "YTZ: zero duration");
        SY = ISYToken(sy_);
        maturity = block.timestamp + duration;
        uint256 rate = ISYToken(sy_).exchangeRate();
        require(rate > 0, "YTZ: zero initial rate");
        initialRate = rate;

        PT = new PrincipalToken("OPNfi Principal SY-USD", "PT-SYUSD", maturity);
        YT = new YieldToken("OPNfi Yield SY-USD", "YT-SYUSD", maturity);
    }

    /// @notice Split `syAmount` SY shares into equal PT and YT.
    function split(uint256 syAmount) external nonReentrant {
        require(!matured, "YTZ: matured");
        require(syAmount > 0, "YTZ: zero");
        IERC20(address(SY)).safeTransferFrom(msg.sender, address(this), syAmount);
        PT.mint(msg.sender, syAmount);
        YT.mint(msg.sender, syAmount);
        emit Split(msg.sender, syAmount, syAmount);
    }

    /// @notice Recombine equal PT + YT back into SY (only before maturity).
    function merge(uint256 amount) external nonReentrant {
        require(!matured, "YTZ: matured");
        require(amount > 0, "YTZ: zero");
        PT.burn(msg.sender, amount);
        YT.burn(msg.sender, amount);
        IERC20(address(SY)).safeTransfer(msg.sender, amount);
        emit Merge(msg.sender, amount, amount);
    }

    /// @notice Permissionless: snapshot the rate once maturity is reached.
    function checkMaturity() public {
        if (!matured && block.timestamp >= maturity) {
            uint256 rate = SY.exchangeRate();
            require(rate > 0, "YTZ: zero maturity rate");
            matured = true;
            maturityRate = rate;
            emit MaturityReached(maturityRate);
        }
    }

    /// @notice After maturity, redeem PT for its principal share of SY.
    /// @dev 1 PT was minted against 1 SY share at `initialRate` worth of asset.
    ///      Principal value = PT * initialRate of asset. In SY shares at maturity
    ///      that is PT * initialRate / maturityRate.
    function redeemPT(uint256 ptAmount) external nonReentrant returns (uint256 syOut) {
        checkMaturity();
        require(matured, "YTZ: not matured");
        require(ptAmount > 0, "YTZ: zero");
        PT.burn(msg.sender, ptAmount);
        syOut = (ptAmount * initialRate) / maturityRate;
        IERC20(address(SY)).safeTransfer(msg.sender, syOut);
        emit RedeemedPT(msg.sender, ptAmount, syOut);
    }

    /// @notice After maturity, redeem YT for the yield share of SY.
    /// @dev Yield per share (in SY) = 1 - initialRate/maturityRate.
    function redeemYT(uint256 ytAmount) external nonReentrant returns (uint256 syOut) {
        checkMaturity();
        require(matured, "YTZ: not matured");
        require(ytAmount > 0, "YTZ: zero");
        YT.burn(msg.sender, ytAmount);
        syOut = ytAmount - (ytAmount * initialRate) / maturityRate;
        if (syOut > 0) {
            IERC20(address(SY)).safeTransfer(msg.sender, syOut);
        }
        emit RedeemedYT(msg.sender, ytAmount, syOut);
    }

    /// @notice Preview how much SY a PT holder would receive at maturity.
    /// @dev Returns 0 if not yet matured (maturityRate not snapshotted).
    function previewRedeemPT(uint256 ptAmount) external view returns (uint256) {
        if (!matured || maturityRate == 0) return 0;
        return (ptAmount * initialRate) / maturityRate;
    }

    /// @notice Preview how much SY a YT holder would receive at maturity.
    /// @dev Returns 0 if not yet matured or if no yield accrued.
    function previewRedeemYT(uint256 ytAmount) external view returns (uint256) {
        if (!matured || maturityRate == 0) return 0;
        return ytAmount - (ytAmount * initialRate) / maturityRate;
    }

    /// @notice Implied fixed APR (bps) if buying PT at `ptPrice` (SY per PT, 1e18).
    function impliedFixedRateBps(uint256 ptPrice) external view returns (uint256) {
        require(ptPrice > 0 && ptPrice <= ONE, "YTZ: bad price");
        uint256 timeToMaturity = block.timestamp >= maturity ? 0 : maturity - block.timestamp;
        if (timeToMaturity == 0) return 0;
        // discount = (1 - price); annualized linearly for a readable demo metric.
        uint256 discount = ONE - ptPrice;
        return (discount * 10_000 * 365 days) / (ptPrice * timeToMaturity);
    }
}
