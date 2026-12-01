// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { AbstractPayer } from "@reactive/src/base/AbstractPayer.sol";
import { TripwireBase } from "./Base.t.sol";
import { Tripwire } from "../src/Tripwire.sol";
import { TripwireVault } from "../src/TripwireVault.sol";
import { TripwireTypes } from "../src/interfaces/ITripwireEvents.sol";
import { MockSystem } from "./mocks/MockSystem.sol";

contract TripwireTest is TripwireBase {
    event TripwireFired(uint256 indexed incident, uint8 indexed reason, uint256 chainId, uint256 originTx, uint256 detail);
    event FreezeConfirmed(uint256 indexed incident, uint256 indexed chainId, address indexed vault, uint256 confirmTx, uint256 elapsed);

    // ------------------------------------------------------------ setup

    function test_subscribesFiveTopicsPerVault() public view {
        assertEq(sys.subCount(), 10);
        (uint256 c0, address a0, uint256 t0) = sys.subs(0);
        assertEq(c0, BASE);
        assertEq(a0, address(vBase));
        assertEq(t0, uint256(keccak256("Payment(uint256,address,bytes32,uint256,address)")));
        (uint256 c9, address a9,) = sys.subs(9);
        assertEq(c9, UNI);
        assertEq(a9, address(vUni));
        assertEq(tw.vaultCount(), 2);
        Tripwire.VaultInfo[] memory vs = tw.vaults();
        assertEq(vs[1].vault, address(vUni));
        assertEq(tw.vaultAt(0).chainId, BASE);
    }

    function test_addVaultGuards() public {
        vm.startPrank(owner);
        vm.expectRevert(abi.encodeWithSelector(Tripwire.VaultExists.selector, BASE, address(vBase)));
        tw.addVault(BASE, address(vBase));
        vm.expectRevert(Tripwire.ZeroAddress.selector);
        tw.addVault(BASE, address(0));
        for (uint160 i = 1; i <= 6; ++i) tw.addVault(1, address(i));
        vm.expectRevert(Tripwire.TooManyVaults.selector);
        tw.addVault(1, address(7));
        vm.stopPrank();
        vm.prank(attacker);
        vm.expectRevert(Tripwire.NotOwner.selector);
        tw.addVault(2, address(9));
    }

    function test_rulesValidation() public {
        Tripwire.Rules memory r = defaultRules();
        vm.startPrank(owner);
        r.window = 11;
        vm.expectRevert(Tripwire.BadRules.selector);
        tw.setRules(r);
        r.window = 13;
        vm.expectRevert(Tripwire.BadRules.selector);
        tw.setRules(r);
        r = defaultRules();
        r.burstMax = 0;
        vm.expectRevert(Tripwire.BadRules.selector);
        tw.setRules(r);
        r.burstMax = 8;
        vm.expectRevert(Tripwire.BadRules.selector);
        tw.setRules(r);
        r = defaultRules();
        r.burstWindow = 0;
        vm.expectRevert(Tripwire.BadRules.selector);
        tw.setRules(r);
        r = defaultRules();
        r.budget = 1;
        tw.setRules(r);
        vm.stopPrank();
        (uint128 budget,,,,,) = tw.rules();
        assertEq(budget, 1);
        vm.prank(attacker);
        vm.expectRevert(Tripwire.NotOwner.selector);
        tw.setRules(r);
        vm.expectRevert(Tripwire.ZeroAddress.selector);
        new Tripwire(address(0), defaultRules());
    }

    function test_reactOnlySystem() public {
        IReactive.LogRecord memory r;
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, attacker, SYSTEM_ADDR));
        tw.react(r);
    }

    function test_unknownVaultIgnored() public {
        IReactive.LogRecord memory r;
        r.chainId = BASE;
        r.contractAddress = attacker;
        r.topic0 = uint256(keccak256("PanicRequested(address,uint256)"));
        vm.prank(SYSTEM_ADDR);
        tw.react(r);
        assertFalse(tw.tripped());
        // known address on the wrong chain is also ignored
        r.contractAddress = address(vBase);
        r.chainId = UNI;
        vm.prank(SYSTEM_ADDR);
        tw.react(r);
        assertFalse(tw.tripped());
    }

    // ------------------------------------------------------------ rules

    function test_normalPaymentsAcrossChainsDoNotTrip() public {
        payOn(vBase, hosting, 100e6, ref("H-1"));
        vm.warp(block.timestamp + 61);
        payOn(vUni, apiVendor, 100e6, ref("A-1"));
        relay();
        assertFalse(tw.tripped());
        assertEq(tw.paymentsSeen(), 2);
        assertEq(tw.volumeSeen(), 200e6);
        assertEq(tw.windowSpent(), 200e6);
        assertEq(tw.refChain(ref("H-1")), BASE + 1);
        assertEq(tw.refChain(ref("A-1")), UNI + 1);
    }

    function test_unlistedPayeeFreezesEveryChain() public {
        payOn(vBase, attacker, 10e6, ref("EVIL-1"));
        vm.expectEmit(address(tw));
        emit TripwireFired(1, TripwireTypes.REASON_UNLISTED_PAYEE, BASE, 1, uint256(uint160(attacker)));
        uint256 delivered = relay();
        assertEq(delivered, 2);
        assertTrue(tw.tripped());
        assertTrue(vBase.frozen());
        assertTrue(vUni.frozen());
        assertEq(vUni.incident(), 1);
        assertTrue(tw.vaultAt(0).frozen);
        assertTrue(tw.vaultAt(1).frozen);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.VaultFrozen.selector, 1));
        vUni.pay(attacker, 10e6, ref("EVIL-2"));
    }

    function test_allowlistOffLetsNewPayeesThrough() public {
        Tripwire.Rules memory r = defaultRules();
        r.allowlistOn = false;
        vm.prank(owner);
        tw.setRules(r);
        payOn(vBase, attacker, 10e6, ref("NEW-1"));
        relay();
        assertFalse(tw.tripped());
    }

    function test_doublePayAcrossChains() public {
        payOn(vBase, hosting, 40e6, ref("INV-77"));
        relay();
        assertFalse(tw.tripped());
        payOn(vUni, hosting, 40e6, ref("INV-77"));
        vm.expectEmit(address(tw));
        emit TripwireFired(1, TripwireTypes.REASON_DOUBLE_PAY, UNI, 2, uint256(ref("INV-77")));
        relay();
        assertTrue(vBase.frozen() && vUni.frozen());
    }

    function test_doublePayOffIgnored() public {
        Tripwire.Rules memory r = defaultRules();
        r.doublePayOn = false;
        vm.prank(owner);
        tw.setRules(r);
        payOn(vBase, hosting, 40e6, ref("INV-77"));
        payOn(vUni, hosting, 40e6, ref("INV-77"));
        relay();
        assertFalse(tw.tripped());
    }

    function test_globalBudgetAcrossChains() public {
        // each vault stays under its own 200 cap, together they pass the 500 budget
        payOn(vBase, hosting, 200e6, ref("B1"));
        vm.warp(block.timestamp + 61);
        payOn(vUni, apiVendor, 200e6, ref("U1"));
        vm.warp(block.timestamp + 61);
        relay();
        assertFalse(tw.tripped());
        payOn(vBase, hosting, 150e6, ref("B2"));
        vm.expectEmit(address(tw));
        emit TripwireFired(1, TripwireTypes.REASON_GLOBAL_BUDGET, BASE, 3, 550e6);
        relay();
        assertTrue(vBase.frozen() && vUni.frozen());
    }

    function test_budgetWindowRollsOver() public {
        payOn(vBase, hosting, 200e6, ref("B1"));
        payOn(vUni, apiVendor, 200e6, ref("U1"));
        relay();
        vm.warp(block.timestamp + 3601);
        assertEq(tw.windowSpent(), 0);
        payOn(vBase, hosting, 200e6, ref("B2"));
        relay();
        assertFalse(tw.tripped());
        assertEq(tw.windowSpent(), 200e6);
    }

    function test_budgetBucketsPartialExpiry() public {
        payOn(vBase, hosting, 200e6, ref("B1"));
        relay();
        vm.warp(block.timestamp + 1800);
        payOn(vUni, apiVendor, 200e6, ref("U1"));
        relay();
        assertEq(tw.windowSpent(), 400e6);
        vm.warp(block.timestamp + 1900); // first payment left the window, second has not
        assertEq(tw.windowSpent(), 200e6);
    }

    function test_burstAcrossChains() public {
        Tripwire.Rules memory r = defaultRules();
        r.budget = 10_000e6;
        vm.prank(owner);
        tw.setRules(r);
        payOn(vBase, hosting, 1e6, ref("1"));
        payOn(vUni, hosting, 1e6, ref("2"));
        payOn(vBase, apiVendor, 1e6, ref("3"));
        payOn(vUni, apiVendor, 1e6, ref("4"));
        relay();
        assertFalse(tw.tripped());
        assertEq(tw.burstCount(), 4);
        payOn(vBase, hosting, 1e6, ref("5"));
        vm.expectEmit(address(tw));
        emit TripwireFired(1, TripwireTypes.REASON_BURST, BASE, 5, 5);
        relay();
        assertTrue(vBase.frozen() && vUni.frozen());
    }

    function test_burstSlowPaymentsDoNotTrip() public {
        Tripwire.Rules memory r = defaultRules();
        r.budget = 10_000e6;
        vm.prank(owner);
        tw.setRules(r);
        for (uint256 i; i < 12; ++i) {
            payOn(i % 2 == 0 ? vBase : vUni, hosting, 1e6, bytes32(i + 1));
            relay();
            vm.warp(block.timestamp + 16);
        }
        assertFalse(tw.tripped());
    }

    function test_panicOnOneChainFreezesTheOther() public {
        vm.prank(owner);
        vUni.panic();
        assertTrue(vUni.frozen());
        assertFalse(vBase.frozen());
        relay();
        assertEq(tw.tripReason(), TripwireTypes.REASON_PANIC);
        assertEq(tw.incident(), 1);
        assertTrue(vBase.frozen());
        assertEq(vBase.incident(), 1);
        assertEq(vUni.incident(), 1);
        assertTrue(tw.vaultAt(0).frozen && tw.vaultAt(1).frozen);
    }

    function test_ownerFireAndRearmFromReactive() public {
        vm.prank(attacker);
        vm.expectRevert(Tripwire.NotOwner.selector);
        tw.ownerFire();
        vm.prank(owner);
        tw.ownerFire();
        assertEq(tw.tripReason(), TripwireTypes.REASON_MANUAL);
        relay();
        assertTrue(vBase.frozen() && vUni.frozen());
        vm.prank(owner);
        tw.ownerFire(); // already tripped, noop
        assertEq(tw.incident(), 1);
        vm.prank(owner);
        tw.ownerRearm();
        relay();
        assertFalse(vBase.frozen() || vUni.frozen());
        assertFalse(tw.tripped());
        assertFalse(tw.vaultAt(0).frozen);
    }

    function test_rearmFromAnyChainReleasesAll() public {
        payOn(vBase, attacker, 10e6, ref("EVIL"));
        relay();
        vm.prank(owner);
        vUni.requestRearm();
        relay();
        assertFalse(tw.tripped());
        assertFalse(vBase.frozen());
        assertFalse(vUni.frozen());
        assertEq(tw.windowSpent(), 0);
        assertEq(tw.burstCount(), 0);
        // working again
        payOn(vBase, hosting, 10e6, ref("OK"));
        relay();
        assertFalse(tw.tripped());
    }

    function test_rearmWhenNotTrippedIsNoop() public {
        vm.prank(owner);
        vBase.requestRearm();
        relay();
        assertEq(sys.pendingCount(), 0);
        assertFalse(tw.tripped());
    }

    function test_secondIncidentGetsNewNumber() public {
        payOn(vBase, attacker, 1e6, ref("E1"));
        relay();
        vm.prank(owner);
        vBase.requestRearm();
        relay();
        payOn(vUni, attacker, 1e6, ref("E2"));
        relay();
        assertEq(tw.incident(), 2);
        assertEq(vBase.incident(), 2);
        assertTrue(vBase.frozen() && vUni.frozen());
    }

    function test_paymentsWhileTrippedAreRecordedNotRefired() public {
        payOn(vBase, attacker, 1e6, ref("E1"));
        // the second payment lands on Unichain before the freeze arrives there
        payOn(vUni, attacker, 1e6, ref("E2"));
        relay();
        assertEq(tw.incident(), 1);
        assertEq(tw.paymentsSeen(), 2);
    }

    function test_freezeConfirmedRecordsElapsed() public {
        payOn(vBase, attacker, 1e6, ref("E1"));
        // react to payment, but deliver callbacks one second later
        relayOnlyReact();
        vm.warp(block.timestamp + 2);
        MockSystem.Cb[] memory cbs = sys.drain();
        for (uint256 i; i < cbs.length; ++i) {
            proxyOf[cbs[i].chainId].deliver(cbs[i].recipient, cbs[i].payload, cbs[i].requester, cbs[i].gasLimit);
        }
        vm.expectEmit(address(tw));
        emit FreezeConfirmed(1, BASE, address(vBase), 2, 2);
        relayOnlyReact();
    }

    function test_staleFrozenAckIgnored() public {
        IReactive.LogRecord memory r;
        r.chainId = BASE;
        r.contractAddress = address(vBase);
        r.topic0 = uint256(keccak256("Frozen(uint256,uint8,uint256,uint256,uint256)"));
        r.topic1 = 5;
        r.opCode = 3;
        vm.prank(SYSTEM_ADDR);
        tw.react(r);
        assertFalse(tw.vaultAt(0).frozen);
    }

    function test_fundingWithdrawAndDebt() public {
        vm.deal(address(this), 2 ether);
        (bool ok,) = address(tw).call{ value: 1 ether }("");
        assertTrue(ok);
        sys.setDebt(address(tw), 0.25 ether);
        tw.coverDebt();
        assertEq(address(tw).balance, 0.75 ether);
        vm.prank(attacker);
        vm.expectRevert(Tripwire.NotOwner.selector);
        tw.withdraw(payable(attacker), 1);
        vm.prank(owner);
        tw.withdraw(payable(owner), 0.5 ether);
        assertEq(owner.balance, 0.5 ether);
        vm.prank(owner);
        vm.expectRevert(Tripwire.ZeroAddress.selector);
        tw.withdraw(payable(address(0)), 1);
        Tripwire t2 = new Tripwire{ value: 0.1 ether }(owner, defaultRules());
        assertEq(address(t2).balance, 0.1 ether);
    }

    function test_transferOwnership() public {
        vm.prank(owner);
        vm.expectRevert(Tripwire.ZeroAddress.selector);
        tw.transferOwnership(address(0));
        vm.prank(owner);
        tw.transferOwnership(hosting);
        assertEq(tw.owner(), hosting);
    }

    function test_allowlistEdits() public {
        address[] memory a = new address[](1);
        a[0] = hosting;
        vm.prank(owner);
        tw.setAllowed(a, false);
        assertFalse(tw.allowed(hosting));
        vm.prank(attacker);
        vm.expectRevert(Tripwire.NotOwner.selector);
        tw.setAllowed(a, true);
    }

    function test_callbackPayloadShape() public {
        payOn(vBase, attacker, 1e6, ref("E1"));
        relayOnlyReact();
        MockSystem.Cb[] memory cbs = sys.drain();
        assertEq(cbs.length, 2);
        assertEq(cbs[0].chainId, BASE);
        assertEq(cbs[0].recipient, address(vBase));
        assertEq(cbs[1].chainId, UNI);
        assertGe(cbs[0].gasLimit, 100_000);
        assertEq(bytes4(cbs[0].payload), TripwireVault.trip.selector);
        (address first) = abi.decode(_slice(cbs[0].payload, 4), (address));
        assertEq(first, address(0), "first arg reserved for sender injection");
    }

    // ------------------------------------------------------------ helpers

    function relayOnlyReact() internal {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            uint256 cid = chainOf[logs[i].emitter];
            if (cid == 0) continue;
            vm.prank(SYSTEM_ADDR);
            tw.react(toRecord(cid, logs[i]));
        }
    }

    function _slice(bytes memory b, uint256 from) internal pure returns (bytes memory out) {
        out = new bytes(b.length - from);
        for (uint256 i; i < out.length; ++i) out[i] = b[i + from];
    }
}

import { Vm } from "forge-std/Test.sol";
