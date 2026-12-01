// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { MockUSD } from "../src/MockUSD.sol";

contract MockUSDTest is Test {
    function test_metadataAndMint() public {
        MockUSD t = new MockUSD();
        assertEq(t.decimals(), 6);
        assertEq(t.symbol(), "tUSD");
        t.mint(address(1), 10_000e6);
        assertEq(t.balanceOf(address(1)), 10_000e6);
        vm.expectRevert(abi.encodeWithSelector(MockUSD.MintTooLarge.selector, 10_000e6 + 1, 10_000e6));
        t.mint(address(1), 10_000e6 + 1);
    }
}
