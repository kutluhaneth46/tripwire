// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { AbstractPayer } from "@reactive/src/base/AbstractPayer.sol";
import { AbstractCallback } from "@reactive/src/base/AbstractCallback.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { TripwireBase } from "./Base.t.sol";
import { TripwireVault } from "../src/TripwireVault.sol";
import { TripwireTypes } from "../src/interfaces/ITripwireEvents.sol";
import { HostileToken } from "./mocks/HostileToken.sol";

contract TripwireVaultTest is TripwireBase {
    event Payment(uint256 indexed seq, address indexed to, bytes32 indexed ref, uint256 amount, address agent);
    event Frozen(uint256 indexed incident, uint8 indexed reason, uint256 originChainId, uint256 originTx, uint256 evacuated);
    event Rearmed(uint256 indexed incident, bool local);
    event PanicRequested(address indexed by, uint256 at);
    event RearmRequested(uint256 indexed incident, address indexed by);

    function _trip(TripwireVault v, MockLike p, uint256 inc) internal {
        p.deliver(address(v), abi.encodeCall(TripwireVault.trip, (address(0), inc, 2, BASE, 77)), address(tw), 400_000);
    }

    function test_constructorState() public view {
        assertEq(vBase.owner(), owner);
        assertEq(vBase.agent(), agent);
        assertEq(vBase.cap(), 200e6);
        assertEq(vBase.safe(), safe);
        assertEq(address(vBase.token()), address(usdBase));
        assertEq(vBase._CALLBACK_SENDER(), address(tw));
        assertEq(address(vBase._SERVICE_PROVIDER()), address(proxyBase));
        assertFalse(vBase.frozen());
    }

    function test_constructorRejectsZero() public {
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        new TripwireVault(IPayable(payable(address(proxyBase))), address(tw), IERC20(address(0)), owner, agent, 1, safe, false);
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        new TripwireVault(IPayable(payable(address(proxyBase))), address(tw), IERC20(address(usdBase)), address(0), agent, 1, safe, false);
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        new TripwireVault(IPayable(payable(address(proxyBase))), address(tw), IERC20(address(usdBase)), owner, address(0), 1, safe, false);
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        new TripwireVault(IPayable(payable(address(proxyBase))), address(tw), IERC20(address(usdBase)), owner, agent, 1, address(0), false);
    }

    function test_payHappyPath() public {
        vm.expectEmit(address(vBase));
        emit Payment(0, hosting, ref("INV-1"), 50e6, agent);
        payOn(vBase, hosting, 50e6, ref("INV-1"));
        assertEq(usdBase.balanceOf(hosting), 50e6);
        assertEq(vBase.seq(), 1);
        assertEq(vBase.totalPaid(), 50e6);
        assertTrue(vBase.refPaid(ref("INV-1")));
        assertEq(vBase.balance(), 5_000e6 - 50e6);
    }

    function test_payOnlyAgent() public {
        vm.prank(attacker);
        vm.expectRevert(TripwireVault.NotAgent.selector);
        vBase.pay(attacker, 1, ref("x"));
        vm.prank(owner);
        vm.expectRevert(TripwireVault.NotAgent.selector);
        vBase.pay(owner, 1, ref("x"));
    }

    function test_payLocalRules() public {
        vm.startPrank(agent);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.OverCap.selector, 200e6 + 1, 200e6));
        vBase.pay(hosting, 200e6 + 1, ref("a"));
        vm.expectRevert(TripwireVault.ZeroAmount.selector);
        vBase.pay(hosting, 0, ref("a"));
        vm.expectRevert(TripwireVault.EmptyRef.selector);
        vBase.pay(hosting, 1, bytes32(0));
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        vBase.pay(address(0), 1, ref("a"));
        vBase.pay(hosting, 1, ref("a"));
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.RefAlreadyPaid.selector, ref("a")));
        vBase.pay(hosting, 1, ref("a"));
        vm.stopPrank();
    }

    function test_tripFreezesAndBlocksPayments() public {
        vm.expectEmit(address(vBase));
        emit Frozen(3, 2, BASE, 77, 0);
        _trip(vBase, MockLike(address(proxyBase)), 3);
        assertTrue(vBase.frozen());
        assertEq(vBase.incident(), 3);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(TripwireVault.VaultFrozen.selector, 3));
        vBase.pay(hosting, 1, ref("b"));
    }

    function test_tripIsIdempotent() public {
        _trip(vBase, MockLike(address(proxyBase)), 3);
        vm.recordLogs();
        _trip(vBase, MockLike(address(proxyBase)), 3);
        assertEq(vm.getRecordedLogs().length, 0);
    }

    function test_tripRejectsDirectCaller() public {
        vm.prank(attacker);
        vm.expectRevert(abi.encodeWithSelector(AbstractPayer.NotAuthorized.selector, attacker, address(proxyBase)));
        vBase.trip(address(tw), 1, 2, BASE, 0);
    }

    function test_tripRejectsOtherReactiveContract() public {
        address impostor = makeAddr("impostor");
        (bool ok, bytes memory ret) = proxyBase.deliver(
            address(vBase), abi.encodeCall(TripwireVault.trip, (address(0), 1, 2, BASE, 0)), impostor, 400_000
        );
        assertFalse(ok);
        assertEq(ret, abi.encodeWithSelector(AbstractCallback.CallbackNotAuthorized.selector, impostor, address(tw)));
        assertFalse(vBase.frozen());
    }

    function test_tripRejectsWrongProxy() public {
        (bool ok,) = proxyUni.deliver(
            address(vBase), abi.encodeCall(TripwireVault.trip, (address(0), 1, 2, BASE, 0)), address(tw), 400_000
        );
        assertFalse(ok);
        assertFalse(vBase.frozen());
    }

    function test_tripEvacuatesToSafe() public {
        vm.prank(owner);
        vBase.setSafe(safe, true);
        vm.expectEmit(address(vBase));
        emit Frozen(1, 2, BASE, 77, 5_000e6);
        _trip(vBase, MockLike(address(proxyBase)), 1);
        assertEq(usdBase.balanceOf(safe), 5_000e6);
        assertEq(vBase.balance(), 0);
    }

    function test_releaseMatchesIncidentOnly() public {
        _trip(vBase, MockLike(address(proxyBase)), 4);
        proxyBase.deliver(address(vBase), abi.encodeCall(TripwireVault.release, (address(0), 3)), address(tw), 200_000);
        assertTrue(vBase.frozen());
        vm.expectEmit(address(vBase));
        emit Rearmed(4, false);
        proxyBase.deliver(address(vBase), abi.encodeCall(TripwireVault.release, (address(0), 4)), address(tw), 200_000);
        assertFalse(vBase.frozen());
        payOn(vBase, hosting, 1, ref("after"));
    }

    function test_releaseWhenNotFrozenIsNoop() public {
        vm.recordLogs();
        proxyBase.deliver(address(vBase), abi.encodeCall(TripwireVault.release, (address(0), 0)), address(tw), 200_000);
        assertEq(vm.getRecordedLogs().length, 0);
    }

    function test_releaseRejectsImpostor() public {
        _trip(vBase, MockLike(address(proxyBase)), 1);
        (bool ok,) = proxyBase.deliver(
            address(vBase), abi.encodeCall(TripwireVault.release, (address(0), 1)), attacker, 200_000
        );
        assertFalse(ok);
        assertTrue(vBase.frozen());
    }

    function test_panicFreezesLocallyAndEmits() public {
        vm.expectEmit(address(vBase));
        emit Frozen(0, TripwireTypes.REASON_PANIC, block.chainid, 0, 0);
        vm.expectEmit(address(vBase));
        emit PanicRequested(owner, block.timestamp);
        vm.prank(owner);
        vBase.panic();
        assertTrue(vBase.frozen());
        // second panic only re emits the request
        vm.recordLogs();
        vm.prank(owner);
        vBase.panic();
        assertEq(vm.getRecordedLogs().length, 1);
    }

    function test_ownerOnlyFunctions() public {
        vm.startPrank(attacker);
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vBase.panic();
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vBase.requestRearm();
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vBase.ownerRelease();
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vBase.withdraw(attacker, 1);
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vBase.setAgent(attacker);
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vBase.setCap(1);
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vBase.setSafe(attacker, true);
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vBase.transferOwnership(attacker);
        vm.expectRevert(TripwireVault.NotOwner.selector);
        vBase.withdrawNative(payable(attacker), 0);
        vm.stopPrank();
    }

    function test_ownerReleaseEscapeHatch() public {
        _trip(vBase, MockLike(address(proxyBase)), 9);
        vm.expectEmit(address(vBase));
        emit Rearmed(9, true);
        vm.prank(owner);
        vBase.ownerRelease();
        assertFalse(vBase.frozen());
        vm.prank(owner);
        vBase.ownerRelease(); // noop
    }

    function test_withdrawWorksWhileFrozen() public {
        _trip(vBase, MockLike(address(proxyBase)), 1);
        vm.prank(owner);
        vBase.withdraw(owner, 1_000e6);
        assertEq(usdBase.balanceOf(owner), 1_000e6);
        vm.prank(owner);
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        vBase.withdraw(address(0), 1);
    }

    function test_requestRearmEmitsIncident() public {
        _trip(vBase, MockLike(address(proxyBase)), 5);
        vm.expectEmit(address(vBase));
        emit RearmRequested(5, owner);
        vm.prank(owner);
        vBase.requestRearm();
    }

    function test_settersAndOwnership() public {
        address newAgent = makeAddr("newAgent");
        vm.startPrank(owner);
        vBase.setAgent(newAgent);
        vBase.setCap(7);
        vBase.setSafe(hosting, true);
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        vBase.setAgent(address(0));
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        vBase.setSafe(address(0), false);
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        vBase.transferOwnership(address(0));
        vBase.transferOwnership(hosting);
        vm.stopPrank();
        assertEq(vBase.agent(), newAgent);
        assertEq(vBase.cap(), 7);
        assertEq(vBase.safe(), hosting);
        assertTrue(vBase.evacuateOnTrip());
        assertEq(vBase.owner(), hosting);
        vm.prank(agent);
        vm.expectRevert(TripwireVault.NotAgent.selector);
        vBase.pay(hosting, 1, ref("z"));
    }

    function test_nativeFundingAndDebt() public {
        vm.deal(address(this), 1 ether);
        (bool ok,) = address(vBase).call{ value: 0.5 ether }("");
        assertTrue(ok);
        proxyBase.setDebt(address(vBase), 0.1 ether);
        vBase.coverDebt();
        assertEq(address(proxyBase).balance, 0.1 ether);
        vm.prank(owner);
        vBase.withdrawNative(payable(owner), 0.4 ether);
        assertEq(owner.balance, 0.4 ether);
        vm.prank(owner);
        vm.expectRevert(TripwireVault.ZeroAddress.selector);
        vBase.withdrawNative(payable(address(0)), 0);
    }

    function test_payRejectsReentrancy() public {
        HostileToken h = new HostileToken();
        TripwireVault v = new TripwireVault(IPayable(payable(address(proxyBase))), address(tw), IERC20(address(h)), owner, agent, 100, safe, false);
        h.mint(address(v), 1_000);
        h.arm(address(v), abi.encodeCall(TripwireVault.pay, (attacker, 50, keccak256("re"))));
        vm.prank(agent);
        v.pay(hosting, 10, keccak256("first"));
        assertTrue(h.reentered());
        assertFalse(h.reentrySucceeded());
        assertEq(h.balanceOf(attacker), 0);
    }
}

interface MockLike {
    function deliver(address, bytes memory, address, uint64) external returns (bool, bytes memory);
}
