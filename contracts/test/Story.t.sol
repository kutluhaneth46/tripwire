// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { TripwireBase } from "./Base.t.sol";
import { TripwireVault } from "../src/TripwireVault.sol";
import { TripwireTypes } from "../src/interfaces/ITripwireEvents.sol";

/// @notice The demo, end to end: a normal day, a leaked agent key, containment on both chains, evacuation, rearm.
contract StoryTest is TripwireBase {
    function test_leakedKeyIsContainedOnBothChains() public {
        vm.prank(owner);
        vUni.setSafe(safe, true);

        // a normal day across two chains
        payOn(vBase, hosting, 120e6, ref("HOST-NOV"));
        relay();
        vm.warp(block.timestamp + 90);
        payOn(vUni, apiVendor, 80e6, ref("API-NOV"));
        relay();
        assertFalse(tw.tripped());

        // the key leaks; the attacker drains Base first, aiming for Unichain next
        vm.warp(block.timestamp + 600);
        payOn(vBase, attacker, 200e6, ref("x1"));
        relay();

        assertEq(tw.tripReason(), TripwireTypes.REASON_UNLISTED_PAYEE);
        assertTrue(vBase.frozen() && vUni.frozen());
        assertEq(usdUni.balanceOf(safe), 5_000e6 - 80e6, "unichain funds evacuated to the safe");

        vm.startPrank(agent);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.VaultFrozen.selector, 1));
        vUni.pay(attacker, 200e6, ref("x2"));
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.VaultFrozen.selector, 1));
        vBase.pay(attacker, 200e6, ref("x3"));
        vm.stopPrank();
        assertEq(usdBase.balanceOf(attacker) + usdUni.balanceOf(attacker), 200e6, "loss capped at one payment");

        // owner rotates the agent key everywhere and rearms from one chain
        address newAgent = makeAddr("newAgent");
        vm.startPrank(owner);
        vBase.setAgent(newAgent);
        vUni.setAgent(newAgent);
        vBase.requestRearm();
        vm.stopPrank();
        relay();
        assertFalse(vBase.frozen() || vUni.frozen() || tw.tripped());

        vm.prank(agent);
        vm.expectRevert(TripwireVault.NotAgent.selector);
        vBase.pay(attacker, 1, ref("old key"));
        vm.prank(newAgent);
        vBase.pay(hosting, 10e6, ref("HOST-DEC"));
        relay();
        assertFalse(tw.tripped());
    }
}
