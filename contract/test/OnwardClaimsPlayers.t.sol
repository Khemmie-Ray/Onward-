// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {OnwardClaims} from "../src/OnwardClaims.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {MessageHashUtils} from "@openzeppelin/contracts/utils/cryptography/MessageHashUtils.sol";
import {MockG, MockIdentity} from "./OnwardClaims.t.sol";

contract OnwardClaimsPlayersTest is Test {
    OnwardClaims claims;
    MockG g;
    MockIdentity id;

    address owner = address(0xA0);
    uint256 signerPk = 0x5157;
    address signer;
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address eve = address(0xEEEE);

    function setUp() public {
        signer = vm.addr(signerPk);
        g = new MockG();
        id = new MockIdentity();
        OnwardClaims impl = new OnwardClaims();
        bytes memory init = abi.encodeCall(
            OnwardClaims.initialize,
            (owner, signer, address(g), address(id))
        );
        claims = OnwardClaims(address(new ERC1967Proxy(address(impl), init)));
        id.setVerified(alice, true);
        id.setVerified(bob, true);
    }

    function _voucher(address user, uint256 deadline, uint256 pk)
        internal
        view
        returns (bytes memory)
    {
        bytes32 digest = MessageHashUtils.toTypedDataHash(
            claims.domainSeparator(),
            keccak256(abi.encode(claims.PLAYER_TYPEHASH(), user, deadline))
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function test_joinPlayers_addsVerifiedWalletOnce() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _voucher(alice, deadline, signerPk);

        vm.expectEmit(true, false, false, true, address(claims));
        emit OnwardClaims.PlayerJoined(alice, 1);
        vm.prank(alice);
        claims.joinPlayers(deadline, sig);

        assertTrue(claims.isPlayer(alice));
        assertEq(claims.playerCount(), 1);
    }

    function test_joinPlayers_countsEachWallet() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory aliceSig = _voucher(alice, deadline, signerPk);
        bytes memory bobSig = _voucher(bob, deadline, signerPk);
        vm.prank(alice);
        claims.joinPlayers(deadline, aliceSig);
        vm.prank(bob);
        claims.joinPlayers(deadline, bobSig);
        assertEq(claims.playerCount(), 2);
    }

    function test_joinPlayers_revertsWhenAlreadyPlayer() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _voucher(alice, deadline, signerPk);
        vm.prank(alice);
        claims.joinPlayers(deadline, sig);

        vm.prank(alice);
        vm.expectRevert(OnwardClaims.AlreadyPlayer.selector);
        claims.joinPlayers(deadline, sig);
        assertEq(claims.playerCount(), 1);
    }

    function test_joinPlayers_revertsForUnverifiedWallet() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _voucher(eve, deadline, signerPk);
        vm.prank(eve);
        vm.expectRevert(OnwardClaims.NotVerified.selector);
        claims.joinPlayers(deadline, sig);
    }

    function test_joinPlayers_revertsWithAnotherWalletsVoucher() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory aliceSig = _voucher(alice, deadline, signerPk);
        vm.prank(bob);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.joinPlayers(deadline, aliceSig);
    }

    function test_joinPlayers_revertsWhenNotSignedBySigner() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _voucher(alice, deadline, 0xBAD);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.InvalidVoucher.selector);
        claims.joinPlayers(deadline, sig);
    }

    function test_joinPlayers_revertsWhenExpired() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _voucher(alice, deadline, signerPk);
        vm.warp(deadline + 1);
        vm.prank(alice);
        vm.expectRevert(OnwardClaims.VoucherExpired.selector);
        claims.joinPlayers(deadline, sig);
    }

    function test_joinPlayers_revertsWhenPaused() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _voucher(alice, deadline, signerPk);
        vm.prank(owner);
        claims.pause();
        vm.prank(alice);
        vm.expectRevert();
        claims.joinPlayers(deadline, sig);
    }

    function test_joinPlayers_doesNotTouchWelcomeOrReserve() public {
        g.mint(address(claims), 500e18);
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _voucher(alice, deadline, signerPk);
        vm.prank(alice);
        claims.joinPlayers(deadline, sig);
        assertEq(g.balanceOf(address(claims)), 500e18);
        assertFalse(claims.welcomeClaimed(alice));
        assertEq(claims.totalWelcomePaidG(), 0);
    }
}