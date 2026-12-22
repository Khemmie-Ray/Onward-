// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {PausableUpgradeable} from "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import {OnwardBadges} from "../src/OnwardBadges.sol";
import {TestERC20} from "./OnwardBadges.t.sol";

contract OnwardBadgesVouchersTest is Test {
    OnwardBadges badges;
    address owner = address(0xA11CE);
    uint256 signerKey = 0xB0B5;
    address signer;
    uint256 otherKey = 0xBAD;
    address user = address(0xC0DE);
    address other = address(0xDEAD);

    function setUp() public {
        signer = vm.addr(signerKey);
        TestERC20 g = new TestERC20();
        OnwardBadges impl = new OnwardBadges();
        badges = OnwardBadges(
            address(
                new ERC1967Proxy(
                    address(impl),
                    abi.encodeWithSelector(OnwardBadges.initialize.selector, owner, signer, address(g))
                )
            )
        );
    }

    function _sig(uint256 key, address who, string memory slug, uint256 deadline) internal view returns (bytes memory) {
        bytes32 structHash = keccak256(abi.encode(badges.MINT_TYPEHASH(), who, keccak256(bytes(slug)), deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", badges.domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_mintWithVoucher_mintsToSender() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sig(signerKey, user, "wallets-101", deadline);
        vm.prank(user);
        uint256 id = badges.mintWithVoucher("wallets-101", deadline, sig);
        assertEq(badges.ownerOf(id), user);
        assertEq(badges.earnedTokenId(user, keccak256("wallets-101")), id);
    }

    function test_mintWithVoucher_secondMintReturnsSameToken() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sig(signerKey, user, "wallets-101", deadline);
        vm.startPrank(user);
        uint256 a = badges.mintWithVoucher("wallets-101", deadline, sig);
        uint256 b = badges.mintWithVoucher("wallets-101", deadline, sig);
        vm.stopPrank();
        assertEq(a, b);
        assertEq(badges.balanceOf(user), 1);
    }

    function test_mintWithVoucher_signerMintThenVoucherIsNoop() public {
        vm.prank(signer);
        uint256 a = badges.mint(user, "wallets-101");
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sig(signerKey, user, "wallets-101", deadline);
        vm.prank(user);
        uint256 b = badges.mintWithVoucher("wallets-101", deadline, sig);
        assertEq(a, b);
        assertEq(badges.balanceOf(user), 1);
    }

    function test_mintWithVoucher_revertsForAnotherWallet() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sig(signerKey, user, "wallets-101", deadline);
        vm.prank(other);
        vm.expectRevert(OnwardBadges.InvalidVoucher.selector);
        badges.mintWithVoucher("wallets-101", deadline, sig);
    }

    function test_mintWithVoucher_revertsForAnotherSlug() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sig(signerKey, user, "wallets-101", deadline);
        vm.prank(user);
        vm.expectRevert(OnwardBadges.InvalidVoucher.selector);
        badges.mintWithVoucher("scams-101", deadline, sig);
    }

    function test_mintWithVoucher_revertsWhenNotSignedBySigner() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sig(otherKey, user, "wallets-101", deadline);
        vm.prank(user);
        vm.expectRevert(OnwardBadges.InvalidVoucher.selector);
        badges.mintWithVoucher("wallets-101", deadline, sig);
    }

    function test_mintWithVoucher_revertsAfterDeadline() public {
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sig(signerKey, user, "wallets-101", deadline);
        vm.warp(deadline + 1);
        vm.prank(user);
        vm.expectRevert(OnwardBadges.VoucherExpired.selector);
        badges.mintWithVoucher("wallets-101", deadline, sig);
    }

    function test_mintWithVoucher_revertsWhenPaused() public {
        vm.prank(owner);
        badges.pause();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sig(signerKey, user, "wallets-101", deadline);
        vm.prank(user);
        vm.expectRevert(PausableUpgradeable.EnforcedPause.selector);
        badges.mintWithVoucher("wallets-101", deadline, sig);
    }

    function test_mint_stillWorksForSigner() public {
        vm.prank(signer);
        uint256 id = badges.mint(user, "wallets-101");
        assertEq(badges.ownerOf(id), user);
    }
}