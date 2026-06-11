// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "./interfaces/ISYToken.sol";

/// @title SYToken - Standardized Yield wrapper around an underlying asset
/// @notice Models a yield source as a monotonically increasing exchange rate.
///         The rate accrues linearly at a configurable APR (in bps) so the
///         demo/testnet behaves like a real yield-bearing position without
///         needing an external strategy. Shares are 1e18-scaled.
contract SYToken is ERC20, Ownable, ISYToken {
    using SafeERC20 for IERC20;

    uint256 private constant ONE = 1e18;
    uint256 private constant BPS = 10_000;
    uint256 private constant YEAR = 365 days;

    IERC20 public immutable underlying;

    /// @notice Yield rate in basis points per year (e.g. 500 = 5% APR).
    uint256 public aprBps;
    /// @notice Last checkpointed exchange rate (asset per 1e18 share, scaled 1e18).
    uint256 public storedRate;
    /// @notice Timestamp of the last rate checkpoint.
    uint256 public lastAccrual;

    event Accrued(uint256 newRate, uint256 timestamp);
    event AprUpdated(uint256 oldAprBps, uint256 newAprBps);
    event Deposited(address indexed from, address indexed to, uint256 assetAmount, uint256 shares);
    event Redeemed(address indexed from, address indexed to, uint256 shares, uint256 assetAmount);

    constructor(address underlying_, uint256 aprBps_)
        ERC20("Standardized Yield USD", "SY-USD")
        Ownable(msg.sender)
    {
        require(underlying_ != address(0), "SY: zero underlying");
        underlying = IERC20(underlying_);
        aprBps = aprBps_;
        storedRate = ONE;
        lastAccrual = block.timestamp;
    }

    function asset() external view returns (address) {
        return address(underlying);
    }

    /// @notice Current exchange rate including yield accrued since last checkpoint.
    function exchangeRate() public view returns (uint256) {
        uint256 elapsed = block.timestamp - lastAccrual;
        if (elapsed == 0 || aprBps == 0) return storedRate;
        // linear accrual: rate * (1 + apr * elapsed / year)
        uint256 growth = (storedRate * aprBps * elapsed) / (BPS * YEAR);
        return storedRate + growth;
    }

    /// @notice Persist the accrued rate to storage.
    function accrue() public {
        uint256 rate = exchangeRate();
        if (rate != storedRate) {
            storedRate = rate;
        }
        lastAccrual = block.timestamp;
        emit Accrued(storedRate, block.timestamp);
    }

    function setApr(uint256 newAprBps) external onlyOwner {
        accrue();
        emit AprUpdated(aprBps, newAprBps);
        aprBps = newAprBps;
    }

    function previewDeposit(uint256 assetAmount) public view returns (uint256) {
        return (assetAmount * ONE) / exchangeRate();
    }

    function previewRedeem(uint256 shares) public view returns (uint256) {
        return (shares * exchangeRate()) / ONE;
    }

    function deposit(address to, uint256 assetAmount) external returns (uint256 shares) {
        require(assetAmount > 0, "SY: zero amount");
        accrue();
        shares = (assetAmount * ONE) / storedRate;
        require(shares > 0, "SY: zero shares");
        underlying.safeTransferFrom(msg.sender, address(this), assetAmount);
        _mint(to, shares);
        emit Deposited(msg.sender, to, assetAmount, shares);
    }

    function redeem(address to, uint256 shares) external returns (uint256 assetAmount) {
        require(shares > 0, "SY: zero shares");
        accrue();
        assetAmount = (shares * storedRate) / ONE;
        _burn(msg.sender, shares);
        underlying.safeTransfer(to, assetAmount);
        emit Redeemed(msg.sender, to, shares, assetAmount);
    }

    // ISYToken extends IERC20; ERC20 already provides those. Disambiguate decimals.
    function decimals() public pure override(ERC20) returns (uint8) {
        return 18;
    }
}
