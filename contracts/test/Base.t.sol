// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test, Vm } from "forge-std/Test.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { IERC20 } from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import { Tripwire } from "../src/Tripwire.sol";
import { TripwireVault } from "../src/TripwireVault.sol";
import { MockUSD } from "../src/MockUSD.sol";
import { MockSystem } from "./mocks/MockSystem.sol";
import { MockProxy } from "./mocks/MockProxy.sol";

/// @notice Simulates two destination chains and Reactive Network inside one EVM.
///         Vault logs are turned into LogRecords and fed to react(); callbacks requested by the reactive
///         contract are delivered through a per chain mock proxy that injects the sender like the real network.
abstract contract TripwireBase is Test {
    address internal constant SYSTEM_ADDR = 0x8888888888888888888888888888888888888888;
    uint256 internal constant BASE = 84532;
    uint256 internal constant UNI = 1301;

    MockSystem internal sys;
    MockProxy internal proxyBase;
    MockProxy internal proxyUni;
    Tripwire internal tw;
    MockUSD internal usdBase;
    MockUSD internal usdUni;
    TripwireVault internal vBase;
    TripwireVault internal vUni;

    address internal owner = makeAddr("owner");
    address internal agent = makeAddr("agent");
    address internal safe = makeAddr("safe");
    address internal hosting = makeAddr("hosting");
    address internal apiVendor = makeAddr("apiVendor");
    address internal attacker = makeAddr("attacker");

    uint256 internal txCounter = 1;
    mapping(address => uint256) internal chainOf;
    mapping(uint256 => MockProxy) internal proxyOf;

    function defaultRules() internal pure returns (Tripwire.Rules memory) {
        return Tripwire.Rules({
            budget: 500e6,
            window: 3600,
            burstMax: 4,
            burstWindow: 60,
            allowlistOn: true,
            doublePayOn: true
        });
    }

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        MockSystem impl = new MockSystem();
        vm.etch(SYSTEM_ADDR, address(impl).code);
        sys = MockSystem(payable(SYSTEM_ADDR));
        proxyBase = new MockProxy();
        proxyUni = new MockProxy();
        proxyOf[BASE] = proxyBase;
        proxyOf[UNI] = proxyUni;

        tw = new Tripwire(owner, defaultRules());
        usdBase = new MockUSD();
        usdUni = new MockUSD();
        vBase = new TripwireVault(IPayable(payable(address(proxyBase))), address(tw), IERC20(address(usdBase)), owner, agent, 200e6, safe, false);
        vUni = new TripwireVault(IPayable(payable(address(proxyUni))), address(tw), IERC20(address(usdUni)), owner, agent, 200e6, safe, false);
        chainOf[address(vBase)] = BASE;
        chainOf[address(vUni)] = UNI;
        usdBase.mint(address(vBase), 5_000e6);
        usdUni.mint(address(vUni), 5_000e6);

        vm.startPrank(owner);
        tw.addVault(BASE, address(vBase));
        tw.addVault(UNI, address(vUni));
        address[] memory ok = new address[](2);
        ok[0] = hosting;
        ok[1] = apiVendor;
        tw.setAllowed(ok, true);
        vm.stopPrank();
        vm.recordLogs();
    }

    // ------------------------------------------------------------ helpers

    function payOn(TripwireVault v, address to, uint256 amount, bytes32 r) internal {
        vm.prank(agent);
        v.pay(to, amount, r);
    }

    /// @notice Feeds every recorded vault log to react() and delivers resulting callbacks, until quiet.
    /// @return delivered number of callbacks delivered
    function relay() internal returns (uint256 delivered) {
        for (uint256 round; round < 10; ++round) {
            Vm.Log[] memory logs = vm.getRecordedLogs();
            bool any;
            for (uint256 i; i < logs.length; ++i) {
                uint256 cid = chainOf[logs[i].emitter];
                if (cid == 0) continue;
                any = true;
                vm.prank(SYSTEM_ADDR);
                tw.react(toRecord(cid, logs[i]));
            }
            MockSystem.Cb[] memory cbs = sys.drain();
            for (uint256 j; j < cbs.length; ++j) {
                any = true;
                (bool ok,) = proxyOf[cbs[j].chainId].deliver(cbs[j].recipient, cbs[j].payload, cbs[j].requester, cbs[j].gasLimit);
                assertTrue(ok, "callback failed");
                ++delivered;
            }
            if (!any) return delivered;
        }
    }

    function toRecord(uint256 cid, Vm.Log memory l) internal returns (IReactive.LogRecord memory r) {
        r.chainId = cid;
        r.contractAddress = l.emitter;
        r.opCode = l.topics.length;
        if (l.topics.length > 0) r.topic0 = uint256(l.topics[0]);
        if (l.topics.length > 1) r.topic1 = uint256(l.topics[1]);
        if (l.topics.length > 2) r.topic2 = uint256(l.topics[2]);
        if (l.topics.length > 3) r.topic3 = uint256(l.topics[3]);
        r.data = l.data;
        r.blockNumber = block.number;
        r.txHash = txCounter++;
    }

    function ref(string memory s) internal pure returns (bytes32) {
        return keccak256(bytes(s));
    }
}
