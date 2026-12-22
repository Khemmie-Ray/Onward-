// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {OnwardClaims} from "../src/OnwardClaims.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {OwnableUpgradeable} from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import {MockG, MockIdentity} from "./OnwardClaims.t.sol";

/// claim() and claimWelcome(): the user sends the transaction with a voucher
/// the backend signer signed off-chain.
contract OnwardClaimsVouchersTest is Test {
    OnwardClaims claims;
    MockG g;
    MockIdentity id;

    address owner = address(0xA0);
    uint256 signerKey = 0x5157;
    address signer;
    uint256 otherKey = 0xBAD;
    address alice = address(0xA11CE);
    address bob = address(0xB0B);

    bytes32 constant CID = keccak256("claim-1");
    uint256 constant WELCOME = 300e18;

    function setUp() public {
        signer = vm.addr(signerKey);
        g = new MockG();
        id = new MockIdentity();
        OnwardClaims impl = new OnwardClaims();
        ERC1967Proxy proxy = new ERC1967Proxy(
            address(impl),
            abi.encodeCall(OnwardClaims.initialize, (owner, signer, address(g), address(id)))
        );
        claims = OnwardClaims(address(proxy));

        g.mint(address(claims), 20000e18);
        id.setVerified(alice, true);
        id.setVerified(bob, true);

        vm.prank(owner);
        claims.setWelcomeReward(WELCOME);
    }

    // ── helpers ──

    function _sign(uint256 key, bytes32 structHash) internal view returns (bytes memory) {
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", claims.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _claimVoucher(uint256 key, address user, uint256 points, bytes32 cid, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        return _sign(key, keccak256(abi.encode(claims.CLAIM_TYPEHASH(), user, points, cid, deadline)));
    }

    function _welcomeVoucher(uint256 key, address user, uint256 deadline) internal view returns (bytes memory) {
        return _sign(key, keccak256(abi.encode(claims.WELCOME_TYPEHASH(), user, deadline)));
    }

    // ── claim() ──

    function test_claim_paysUserWhoSendsIt() public {
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(signerKey, alice, 100, CID, deadline);

        vm.prank(alice);
        uint256 got = claims.claim(100, CID, deadline, sig);

        assertEq(got, 100e18);
        assertEq(g.balanceOf(alice), 100e18);
        assertTrue(claims.settled(CID));
        assertEq(claims.totalClaimedG(), 100e18);
        assertEq(claims.claimCount(), 1);
    }

    function test_claim_revertsForAnotherWallet() public {
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(signerKey, alice, 100, CID, deadline);

        vm.prank(bob);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.claim(100, CID, deadline, sig);
    }

    function test_claim_revertsWhenNotSignedBySigner() public {
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(otherKey, alice, 100, CID, deadline);

        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.claim(100, CID, deadline, sig);
    }

    function test_claim_revertsWhenPointsChanged() public {
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(signerKey, alice, 100, CID, deadline);

        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.claim(200, CID, deadline, sig);
    }

    function test_claim_revertsAfterDeadline() public {
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(signerKey, alice, 100, CID, deadline);

        vm.warp(deadline + 1);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.VoucherExpired.selector);
        claims.claim(100, CID, deadline, sig);
    }

    function test_claim_revertsOnReplay() public {
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(signerKey, alice, 100, CID, deadline);

        vm.startPrank(alice);
        claims.claim(100, CID, deadline, sig);
        vm.expectRevert(OnwardClaims.AlreadySettled.selector);
        claims.claim(100, CID, deadline, sig);
        vm.stopPrank();
    }

    function test_claim_andSettle_shareClaimIds() public {
        vm.prank(signer);
        claims.settle(alice, 100, CID);

        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(signerKey, alice, 100, CID, deadline);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.AlreadySettled.selector);
        claims.claim(100, CID, deadline, sig);
    }

    function test_claim_respectsDailyCap() public {
        uint256 deadline = block.timestamp + 15 minutes;
        // perUserDailyCapG defaults to 200 G$.
        vm.startPrank(alice);
        claims.claim(200, CID, deadline, _claimVoucher(signerKey, alice, 200, CID, deadline));
        bytes32 cid2 = keccak256("claim-2");
        bytes memory sig2 = _claimVoucher(signerKey, alice, 100, cid2, deadline);
        vm.expectRevert(OnwardClaims.ExceedsUserDailyCap.selector);
        claims.claim(100, cid2, deadline, sig2);
        vm.stopPrank();
    }

    function test_claim_revertsWhenUnverified() public {
        address eve = address(0xEEEE);
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(signerKey, eve, 100, CID, deadline);

        vm.prank(eve);
        vm.expectRevert(OnwardClaims.NotVerified.selector);
        claims.claim(100, CID, deadline, sig);
    }

    function test_claim_revertsWhenPaused() public {
        vm.prank(owner);
        claims.pause();

        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(signerKey, alice, 100, CID, deadline);
        vm.prank(alice);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        claims.claim(100, CID, deadline, sig);
    }

    function test_claim_oldVouchersDieWhenSignerChanges() public {
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _claimVoucher(signerKey, alice, 100, CID, deadline);

        vm.prank(owner);
        claims.setSigner(address(0x1234));

        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.claim(100, CID, deadline, sig);
    }

    function test_settle_stillWorks() public {
        vm.prank(signer);
        uint256 got = claims.settle(alice, 100, CID);
        assertEq(got, 100e18);
        assertEq(g.balanceOf(alice), 100e18);
    }

    // ── claimWelcome() ──

    function test_welcome_paysOnce() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _welcomeVoucher(signerKey, alice, deadline);

        vm.startPrank(alice);
        uint256 got = claims.claimWelcome(deadline, sig);
        assertEq(got, WELCOME);
        assertEq(g.balanceOf(alice), WELCOME);
        assertTrue(claims.welcomeClaimed(alice));
        assertEq(claims.totalWelcomePaidG(), WELCOME);

        vm.expectRevert(OnwardClaims.WelcomeAlreadyClaimed.selector);
        claims.claimWelcome(deadline, sig);
        vm.stopPrank();
    }

    function test_welcome_doesNotTouchClaimCaps() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _welcomeVoucher(signerKey, alice, deadline);
        vm.prank(alice);
        claims.claimWelcome(deadline, sig);

        assertEq(claims.userClaimedToday(alice), 0);
        assertEq(claims.claimedGloballyToday(), 0);
        assertEq(claims.totalClaimedG(), 0);
    }

    function test_welcome_revertsForAnotherWallet() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _welcomeVoucher(signerKey, alice, deadline);

        vm.prank(bob);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.claimWelcome(deadline, sig);
    }

    function test_welcome_revertsWhenNotSignedBySigner() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _welcomeVoucher(otherKey, alice, deadline);

        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.claimWelcome(deadline, sig);
    }

    function test_welcome_revertsAfterDeadline() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _welcomeVoucher(signerKey, alice, deadline);

        vm.warp(deadline + 1);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.VoucherExpired.selector);
        claims.claimWelcome(deadline, sig);
    }

    function test_welcome_revertsWhenUnverified() public {
        address eve = address(0xEEEE);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _welcomeVoucher(signerKey, eve, deadline);

        vm.prank(eve);
        vm.expectRevert(OnwardClaims.NotVerified.selector);
        claims.claimWelcome(deadline, sig);
    }

    function test_welcome_revertsWhenSwitchedOff() public {
        vm.prank(owner);
        claims.setWelcomeReward(0);

        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _welcomeVoucher(signerKey, alice, deadline);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.WelcomeDisabled.selector);
        claims.claimWelcome(deadline, sig);
    }

    function test_welcome_revertsWhenReserveIsShort() public {
        vm.prank(owner);
        claims.setWelcomeReward(1_000_000e18);

        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _welcomeVoucher(signerKey, alice, deadline);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InsufficientReserve.selector);
        claims.claimWelcome(deadline, sig);
    }

    function test_welcome_claimVoucherCantBeUsedAsWelcome() public {
        // A claim voucher's signature must not work for claimWelcome.
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _claimVoucher(signerKey, alice, 100, CID, deadline);

        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.claimWelcome(deadline, sig);
    }

    function test_setWelcomeReward_onlyOwner() public {
        vm.prank(signer);
        vm.expectRevert(abi.encodeWithSelector(OwnableUpgradeable.OwnableUnauthorizedAccount.selector, signer));
        claims.setWelcomeReward(1);
    }

    function test_domainSeparator_isBoundToThisProxyAndChain() public view {
        bytes32 expected = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("OnwardClaims"),
                keccak256("1"),
                block.chainid,
                address(claims)
            )
        );
        assertEq(claims.domainSeparator(), expected);
    }

    // ── streakClaimWithVoucher() ──

    function _streakVoucher(uint256 key, address user, uint256 day, uint256 deadline) internal view returns (bytes memory) {
        return _sign(key, keccak256(abi.encode(claims.STREAK_TYPEHASH(), user, day, deadline)));
    }

    function test_streak_paysOnceToSender() public {
        vm.prank(owner);
        claims.setStreakReward(7, 1000e18);
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _streakVoucher(signerKey, alice, 7, deadline);

        vm.startPrank(alice);
        uint256 got = claims.streakClaimWithVoucher(7, deadline, sig);
        assertEq(got, 1000e18);
        assertTrue(claims.streakClaimed(alice, 7));
        vm.expectRevert(OnwardClaims.StreakAlreadyClaimed.selector);
        claims.streakClaimWithVoucher(7, deadline, sig);
        vm.stopPrank();
    }

    function test_streak_signerPathAndVoucherShareTheGuard() public {
        vm.prank(owner);
        claims.setStreakReward(7, 1000e18);
        vm.prank(signer);
        claims.streakClaim(alice, 7);

        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _streakVoucher(signerKey, alice, 7, deadline);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.StreakAlreadyClaimed.selector);
        claims.streakClaimWithVoucher(7, deadline, sig);
    }

    function test_streak_revertsForAnotherWalletOrDay() public {
        vm.prank(owner);
        claims.setStreakReward(7, 1000e18);
        vm.prank(owner);
        claims.setStreakReward(14, 2000e18);
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _streakVoucher(signerKey, alice, 7, deadline);

        vm.prank(bob);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.streakClaimWithVoucher(7, deadline, sig);

        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.streakClaimWithVoucher(14, deadline, sig);
    }

    function test_streak_revertsAfterDeadlineOrBadSigner() public {
        vm.prank(owner);
        claims.setStreakReward(7, 1000e18);
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory bad = _streakVoucher(otherKey, alice, 7, deadline);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.streakClaimWithVoucher(7, deadline, bad);

        bytes memory sig = _streakVoucher(signerKey, alice, 7, deadline);
        vm.warp(deadline + 1);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.VoucherExpired.selector);
        claims.streakClaimWithVoucher(7, deadline, sig);
    }

    function test_streak_welcomeVoucherCantClaimStreak() public {
        vm.prank(owner);
        claims.setStreakReward(7, 1000e18);
        uint256 deadline = block.timestamp + 15 minutes;
        bytes memory sig = _welcomeVoucher(signerKey, alice, deadline);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.streakClaimWithVoucher(7, deadline, sig);
    }
}