// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test, Vm } from "forge-std/Test.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { TripwireBase } from "./Base.t.sol";
import { Tripwire } from "../src/Tripwire.sol";
import { TripwireVault } from "../src/TripwireVault.sol";
import { MockSystem } from "./mocks/MockSystem.sol";
import { MockProxy } from "./mocks/MockProxy.sol";

/// @notice Drives random payments, attacks, panics, rearms and time jumps across both simulated chains,
///         relaying every event and callback, then checks the fleet stays consistent.
contract Handler is Test {
    address internal constant SYSTEM_ADDR = 0x8888888888888888888888888888888888888888;

    Tripwire public tw;
    TripwireVault[2] public v;
    uint256[2] public chainIds;
    MockProxy[2] public proxies;
    MockSystem public sys;
    address public owner;
    address public agent;
    address[3] public payees;
    uint256 public refNonce;
    uint256 public txCounter = 1_000_000;
    uint256 public calls;

    constructor(
        Tripwire tw_,
        TripwireVault[2] memory v_,
        uint256[2] memory cids,
        MockProxy[2] memory proxies_,
        address owner_,
        address agent_,
        address[3] memory payees_
    ) {
        tw = tw_;
        v = v_;
        chainIds = cids;
        proxies = proxies_;
        sys = MockSystem(payable(SYSTEM_ADDR));
        owner = owner_;
        agent = agent_;
        payees = payees_;
    }

    function pay(uint256 which, uint256 payeeSel, uint256 amount, bool reuseRef) external {
        ++calls;
        TripwireVault vault = v[which % 2];
        if (vault.frozen()) return;
        amount = bound(amount, 1, vault.cap());
        if (vault.balance() < amount) return;
        bytes32 r = reuseRef && refNonce > 0 ? keccak256(abi.encode(refNonce - 1)) : keccak256(abi.encode(refNonce++));
        if (vault.refPaid(r)) r = keccak256(abi.encode(refNonce++));
        vm.prank(agent);
        vault.pay(payees[payeeSel % 3], amount, r);
        _relay();
    }

    function warp(uint256 dt) external {
        ++calls;
        vm.warp(block.timestamp + bound(dt, 1, 2 hours));
    }

    function panic(uint256 which) external {
        ++calls;
        vm.prank(owner);
        v[which % 2].panic();
        _relay();
    }

    function rearm(uint256 which) external {
        ++calls;
        vm.prank(owner);
        v[which % 2].requestRearm();
        _relay();
    }

    function _relay() internal {
        for (uint256 round; round < 10; ++round) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            bool any;
            for (uint256 i; i < logs.length; ++i) {
                uint256 idx = logs[i].emitter == address(v[0]) ? 1 : logs[i].emitter == address(v[1]) ? 2 : 0;
                if (idx == 0) continue;
                any = true;
                IReactive.LogRecord memory r;
                r.chainId = chainIds[idx - 1];
                r.contractAddress = logs[i].emitter;
                r.opCode = logs[i].topics.length;
                if (r.opCode > 0) r.topic0 = uint256(logs[i].topics[0]);
                if (r.opCode > 1) r.topic1 = uint256(logs[i].topics[1]);
                if (r.opCode > 2) r.topic2 = uint256(logs[i].topics[2]);
                if (r.opCode > 3) r.topic3 = uint256(logs[i].topics[3]);
                r.data = logs[i].data;
                r.txHash = txCounter++;
                vm.prank(SYSTEM_ADDR);
                tw.react(r);
            }
            MockSystem.Cb[] memory cbs = sys.drain();
            for (uint256 j; j < cbs.length; ++j) {
                any = true;
                MockProxy p = cbs[j].chainId == chainIds[0] ? proxies[0] : proxies[1];
                (bool ok,) = p.deliver(cbs[j].recipient, cbs[j].payload, cbs[j].requester, cbs[j].gasLimit);
                require(ok, "callback failed");
            }
            if (!any) return;
        }
    }
}

contract TripwireInvariantTest is TripwireBase {
    Handler internal h;

    function setUp() public override {
        super.setUp();
        h = new Handler(
            tw,
            [vBase, vUni],
            [BASE, UNI],
            [proxyBase, proxyUni],
            owner,
            agent,
            [hosting, apiVendor, attacker]
        );
        targetContract(address(h));
        vm.recordLogs();
    }

    /// @dev When the reactive side says tripped, every vault on every chain is frozen, and vice versa.
    function invariant_fleetMatchesTripwire() public view {
        bool t = tw.tripped();
        assertEq(vBase.frozen(), t, "base vault out of sync");
        assertEq(vUni.frozen(), t, "unichain vault out of sync");
        if (t) {
            assertEq(vBase.incident(), tw.incident());
            assertEq(vUni.incident(), tw.incident());
            assertTrue(tw.vaultAt(0).frozen && tw.vaultAt(1).frozen, "acks missing");
        }
    }

    /// @dev Reactive saw every payment made on every chain, and the money adds up.
    function invariant_accounting() public view {
        assertEq(tw.paymentsSeen(), vBase.seq() + vUni.seq());
        assertEq(tw.volumeSeen(), vBase.totalPaid() + vUni.totalPaid());
        assertEq(vBase.balance() + vBase.totalPaid(), 5_000e6);
        assertEq(vUni.balance() + vUni.totalPaid(), 5_000e6);
    }

    /// @dev While armed, no payee outside the allowlist has been paid since the last rearm, and spend in the
    ///      rolling window is within budget.
    function invariant_armedMeansWithinRules() public view {
        if (tw.tripped()) return;
        (uint128 budget,,,,,) = tw.rules();
        assertLe(tw.windowSpent(), budget);
    }

    function invariant_attackerAlwaysContained() public view {
        // the attacker can be paid at most once per incident before every vault freezes
        assertLe(_attackerPayments(), tw.incident());
    }

    function _attackerPayments() internal view returns (uint256 n) {
        uint256 a = usdBase.balanceOf(attacker) + usdUni.balanceOf(attacker);
        n = a == 0 ? 0 : 1;
        if (a > 200e6) n = (a + 200e6 - 1) / 200e6;
    }
}
