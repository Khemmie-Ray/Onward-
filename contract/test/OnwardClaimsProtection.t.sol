// test/OnwardClaimsProtection.t.sol
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {OnwardClaims} from "../src/OnwardClaims.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

// Mock G$ with working approve / transferFrom (needed since freeze/restore PULL
// the user's tokens).
contract MockG is IERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;
    function mint(address to, uint256 a) external { balanceOf[to] += a; totalSupply += a; }
    function transfer(address to, uint256 a) external returns (bool) {
        balanceOf[msg.sender] -= a; balanceOf[to] += a; return true;
    }
    function approve(address sp, uint256 a) external returns (bool) {
        allowance[msg.sender][sp] = a; return true;
    }
    function transferFrom(address f, address t, uint256 a) external returns (bool) {
        allowance[f][msg.sender] -= a; balanceOf[f] -= a; balanceOf[t] += a; return true;
    }
}

contract MockIdentity {
    mapping(address => address) public roots;
    function setRoot(address u, address r) external { roots[u] = r; }
    function getWhitelistedRoot(address u) external view returns (address) { return roots[u]; }
}

contract OnwardClaimsProtectionTest is Test {
    OnwardClaims claims;
    MockG gd;
    MockIdentity identity;

    address owner  = address(this);
    address signer = address(0x51611);
    address user   = address(0xBEEF); 

    function setUp() public {
        gd = new MockG();
        identity = new MockIdentity();

        OnwardClaims impl = new OnwardClaims();
        bytes memory initData = abi.encodeWithSelector(
            OnwardClaims.initialize.selector,
            owner,             // _owner
            signer,            // _signer
            address(gd),       // _gDollar
            address(identity)  // _identity
        );
        ERC1967Proxy proxy = new ERC1967Proxy(address(impl), initData);
        claims = OnwardClaims(address(proxy));

        identity.setRoot(user, user); // verified primary wallet

        // Give the user G$ and pre-approve the contract for spending.
        gd.mint(user, 100_000e18);
        vm.prank(user);
        gd.approve(address(claims), type(uint256).max);

        // Configure prices.
        claims.setFreezePrice(500e18);
        claims.setRestorePrices(100e18, 200e18);
    }

    // ── Freeze ──

    function test_buyFreeze_pullsG_andIncrements() public {
        vm.prank(user);
        claims.buyFreeze();
        assertEq(claims.freezesOwned(user), 1, "should own 1 freeze");
        assertEq(gd.balanceOf(user), 100_000e18 - 500e18, "G$ pulled");
        assertEq(gd.balanceOf(address(claims)), 500e18, "contract received G$");
    }

    function test_buyFreeze_accumulates() public {
        vm.startPrank(user);
        claims.buyFreeze();
        claims.buyFreeze();
        vm.stopPrank();
        assertEq(claims.freezesOwned(user), 2, "freezes accumulate");
    }

    function test_buyFreeze_revertsWhenDisabled() public {
        claims.setFreezePrice(0); // disable
        vm.prank(user);
        vm.expectRevert(OnwardClaims.FreezeDisabled.selector);
        claims.buyFreeze();
    }

    function test_consumeFreeze_onlySigner_andDecrements() public {
        vm.prank(user);
        claims.buyFreeze();

        // non-signer can't consume
        vm.prank(address(0xBAD));
        vm.expectRevert(OnwardClaims.NotSigner.selector);
        claims.consumeFreeze(user);

        // signer consumes
        vm.prank(signer);
        uint256 remaining = claims.consumeFreeze(user);
        assertEq(remaining, 0, "freeze consumed");
        assertEq(claims.freezesOwned(user), 0);
    }

    function test_consumeFreeze_revertsWithNoFreeze() public {
        vm.prank(signer);
        vm.expectRevert(OnwardClaims.NoFreezeToConsume.selector);
        claims.consumeFreeze(user);
    }

    // ── Restore ──

    function test_restore_firstThenSubsequentPricing() public {
        // first restore = 100
        vm.prank(user);
        uint256 p1 = claims.restoreStreak();
        assertEq(p1, 100e18, "first restore price");
        assertEq(claims.restoreCount(user), 1);

        // second restore = 200
        vm.prank(user);
        uint256 p2 = claims.restoreStreak();
        assertEq(p2, 200e18, "subsequent restore price");
        assertEq(claims.restoreCount(user), 2);

        // total pulled = 300
        assertEq(gd.balanceOf(address(claims)), 300e18);
    }

    function test_restorePriceFor_view() public {
        assertEq(claims.restorePriceFor(user), 100e18, "first price before any restore");
        vm.prank(user);
        claims.restoreStreak();
        assertEq(claims.restorePriceFor(user), 200e18, "subsequent after one restore");
    }

    function test_restore_revertsWhenNotPriced() public {
        claims.setRestorePrices(0, 0);
        vm.prank(user);
        vm.expectRevert(OnwardClaims.RestoreNotPriced.selector);
        claims.restoreStreak();
    }

    // ── Config gating ──

    function test_setPrices_ownerOnly() public {
        vm.prank(address(0xBAD));
        vm.expectRevert();
        claims.setFreezePrice(999e18);

        vm.prank(address(0xBAD));
        vm.expectRevert();
        claims.setRestorePrices(1, 2);
    }

    function test_collectedTotal_tracks() public {
        vm.startPrank(user);
        claims.buyFreeze();        // 500
        claims.restoreStreak();    // 100
        vm.stopPrank();
        assertEq(claims.totalStreakProtectionCollectedG(), 600e18);
    }
}