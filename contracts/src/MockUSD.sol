// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { ERC20 } from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title MockUSD
/// @notice Six decimal test dollar used by the Tripwire demo vaults on testnets.
/// @dev Anyone can mint a small amount so the demo can be reproduced without asking me for tokens.
contract MockUSD is ERC20 {
    uint256 public constant MINT_LIMIT = 10_000e6;

    error MintTooLarge(uint256 requested, uint256 limit);

    constructor() ERC20("Tripwire Test USD", "tUSD") { }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        if (amount > MINT_LIMIT) revert MintTooLarge(amount, MINT_LIMIT);
        _mint(to, amount);
    }
}
