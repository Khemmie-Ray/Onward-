// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {OnwardClaims} from "../src/OnwardClaims.sol";
import {
    ERC1967Proxy
} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

// Minimal mock G$ token.
contract MockG is IERC20 {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public totalSupply;
    function mint(address to, uint256 amt) external {
        balanceOf[to] += amt;
        totalSupply += amt;
    }
    function transfer(address to, uint256 amt) external returns (bool) {
        balanceOf[msg.sender] -= amt;
        balanceOf[to] += amt;
        return true;
    }
    function transferFrom(
        address from,
        address to,
        uint256 amt
    ) external returns (bool) {
        allowance[from][msg.sender] -= amt;
        balanceOf[from] -= amt;
        balanceOf[to] += amt;
        return true;
    }
    function approve(address sp, uint256 amt) external returns (bool) {
        allowance[msg.sender][sp] = amt;
        return true;
    }
}

// Mock GoodDollar Identity: control getWhitelistedRoot per address.
contract MockIdentity {
    mapping(address => address) public roots;
    function setRoot(address u, address r) external {
        roots[u] = r;
    }
    function getWhitelistedRoot(address u) external view returns (address) {
        return roots[u];
    }
}

contract OnwardClaimsStreakTest is Test {
    OnwardClaims claims;
    MockG gd;
    MockIdentity identity;

    address owner = address(this);
    address signer = address(0x51611);
    address primary = address(0xA11CE); // verified: root == self
    address linked = address(0xB0B); // linked: root != self

    function setUp() public {
        gd = new MockG();
        identity = new MockIdentity();

        OnwardClaims impl = new OnwardClaims();
        bytes memory initData = abi.encodeWithSelector(
            OnwardClaims.initialize.selector,
            owner, // _owner
            signer, // _signer
            address(gd), // _gDollar
            address(identity) // _identity
        );
        ERC1967Proxy proxy = new ERC1967Proxy(address(impl), initData);
        claims = OnwardClaims(address(proxy));

        identity.setRoot(primary, primary);
        identity.setRoot(linked, primary);

        gd.mint(address(claims), 1_000_000e18);
        claims.setStreakReward(7, 1000e18);
    }

    function test_setStreakReward_ownerOnly() public {
        vm.prank(address(0xDEAD));
        vm.expectRevert();
        claims.setStreakReward(14, 2500e18);
    }

    function test_streakClaim_paysConfiguredAmountOnce() public {
        vm.prank(signer);
        claims.streakClaim(primary, 7);
        assertEq(gd.balanceOf(primary), 1000e18, "should receive 1000 G$");
    }

    function test_streakClaim_cannotDoubleClaim() public {
        vm.prank(signer);
        claims.streakClaim(primary, 7);
        vm.prank(signer);
        vm.expectRevert(OnwardClaims.StreakAlreadyClaimed.selector);
        claims.streakClaim(primary, 7);
    }

    function test_streakClaim_unconfiguredMilestoneReverts() public {
        vm.prank(signer);
        vm.expectRevert(OnwardClaims.MilestoneNotConfigured.selector);
        claims.streakClaim(primary, 99);
    }

    function test_streakClaim_linkedWalletReverts() public {
        vm.prank(signer);
        vm.expectRevert(OnwardClaims.NotVerified.selector);
        claims.streakClaim(linked, 7);
    }

    function test_streakClaim_onlySigner() public {
        vm.prank(address(0xDEAD));
        vm.expectRevert(OnwardClaims.NotSigner.selector);
        claims.streakClaim(primary, 7);
    }

    function test_changingRewardAffectsOnlyFutureClaims() public {
        vm.prank(signer);
        claims.streakClaim(primary, 7); // paid 1000
        claims.setStreakReward(7, 5000e18); // raise it
        // primary already claimed 7, can't reclaim the new amount
        vm.prank(signer);
        vm.expectRevert(OnwardClaims.StreakAlreadyClaimed.selector);
        claims.streakClaim(primary, 7);
        // a different verified user gets the NEW amount
        address primary2 = address(0xCAFE);
        identity.setRoot(primary2, primary2);
        vm.prank(signer);
        claims.streakClaim(primary2, 7);
        assertEq(
            gd.balanceOf(primary2),
            5000e18,
            "new user gets updated amount"
        );
    }
}
