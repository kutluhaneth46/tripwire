// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { TripwireBase } from "./Base.t.sol";
import { Tripwire } from "../src/Tripwire.sol";
import { TripwireVault } from "../src/TripwireVault.sol";

contract TripwireFuzzTest is TripwireBase {
    uint256[] internal ts;
    uint256[] internal amts;

    /// @notice If the tripwire has not fired, the exact spend over the guaranteed window never passed the budget.
    function testFuzz_budgetNeverExceededSilently(uint256 seed) public {
        Tripwire.Rules memory r = defaultRules();
        r.burstMax = 7;
        r.burstWindow = 1;
        vm.prank(owner);
        tw.setRules(r);
        uint256 guaranteed = r.window - r.window / 12;
        for (uint256 i; i < 14; ++i) {
            uint256 h = uint256(keccak256(abi.encode(seed, i)));
            uint256 amount = 1 + (h % 200e6);
            vm.warp(block.timestamp + 1 + ((h >> 64) % 900));
            payOn((h >> 128) % 2 == 0 ? vBase : vUni, (h >> 160) % 2 == 0 ? hosting : apiVendor, amount, bytes32(i + 1));
            relay();
            ts.push(block.timestamp);
            amts.push(amount);
            uint256 exact;
            for (uint256 j; j < ts.length; ++j) {
                if (ts[j] + guaranteed > block.timestamp) exact += amts[j];
            }
            if (tw.tripped()) {
                assertTrue(vBase.frozen() && vUni.frozen());
                return;
            }
            assertLe(exact, r.budget, "spend over budget went unnoticed");
            assertLe(tw.windowSpent(), r.budget);
        }
    }

    /// @notice Burst fires exactly when more than burstMax payments land inside the burst window.
    function testFuzz_burstThreshold(uint8 burstMax, uint8 n) public {
        burstMax = uint8(bound(burstMax, 1, 7));
        n = uint8(bound(n, 1, 8));
        Tripwire.Rules memory r = defaultRules();
        r.budget = type(uint128).max;
        r.burstMax = burstMax;
        r.burstWindow = 30;
        vm.prank(owner);
        tw.setRules(r);
        for (uint256 i; i < n && !tw.tripped(); ++i) {
            payOn(i % 2 == 0 ? vBase : vUni, hosting, 1e6, bytes32(i + 1));
            relay();
            vm.warp(block.timestamp + 1);
        }
        assertEq(tw.tripped(), n > burstMax);
        assertEq(vBase.frozen(), n > burstMax);
        assertEq(vUni.frozen(), n > burstMax);
    }

    /// @notice Any payee outside the allowlist on any chain freezes every chain.
    function testFuzz_unlistedPayeeAlwaysTrips(address payee, uint256 amount, bool onUni) public {
        vm.assume(payee != hosting && payee != apiVendor && payee != address(0));
        vm.assume(payee != address(vBase) && payee != address(vUni));
        amount = bound(amount, 1, 200e6);
        payOn(onUni ? vUni : vBase, payee, amount, keccak256(abi.encode(payee)));
        relay();
        assertTrue(tw.tripped());
        assertTrue(vBase.frozen() && vUni.frozen());
    }

    /// @notice The vault cap holds for any amount.
    function testFuzz_vaultCap(uint256 amount) public {
        amount = bound(amount, 1, type(uint128).max);
        vm.prank(agent);
        if (amount > 200e6) {
            vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, amount, 200e6));
        }
        vBase.pay(hosting, amount, keccak256("cap"));
    }

    /// @notice A ref is only ever accepted once across the whole fleet while double pay detection is on.
    function testFuzz_doublePay(bytes32 r_, bool firstUni) public {
        vm.assume(r_ != bytes32(0));
        payOn(firstUni ? vUni : vBase, hosting, 1e6, r_);
        relay();
        assertFalse(tw.tripped());
        payOn(firstUni ? vBase : vUni, hosting, 1e6, r_);
        relay();
        assertTrue(tw.tripped());
    }
}
