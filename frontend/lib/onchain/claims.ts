import {
  decodeEventLog,
  keccak256,
  toBytes,
  type Address,
  type Hex,
} from "viem";
import { celo } from "viem/chains";
import {
  publicClient,
  walletClient,
  waitForReceipt,
} from "@/lib/onchain/badges";
import { onwardClaimsAbi } from "@/constants/abis";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";

export function makeClaimId(userWallet: Address, nonce: string): `0x${string}` {
  return keccak256(toBytes(`${userWallet.toLowerCase()}:${nonce}`));
}

export class SentButUnconfirmedError extends Error {
  constructor(
    public txHash: Hex,
    cause: unknown,
  ) {
    super(
      `sent ${txHash} but not confirmed: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
}

export type SettleResult = {
  txHash: `0x${string}`;
  gAmount: bigint;
};

export async function settleClaim(args: {
  userWallet: Address;
  points: number;
  claimId: `0x${string}`;
}): Promise<SettleResult> {
  const { userWallet, points, claimId } = args;
  const contract = CONTRACT_ADDRESSES.onwardClaims;

  const { request } = await publicClient.simulateContract({
    account: walletClient.account,
    address: contract,
    abi: onwardClaimsAbi,
    functionName: "settle",
    args: [userWallet, BigInt(points), claimId],
  });

  const txHash = await walletClient.writeContract(request);
  let receipt;
  try {
    receipt = await waitForReceipt(txHash);
  } catch (err) {
    throw new SentButUnconfirmedError(txHash, err);
  }

  if (receipt.status !== "success")
    throw new Error(`settle reverted: ${txHash}`);

  const gAmount = (await publicClient.readContract({
    address: contract,
    abi: onwardClaimsAbi,
    functionName: "pointsToG",
    args: [BigInt(points)],
  })) as bigint;

  return { txHash, gAmount };
}

export async function getClaimableNow(userWallet: Address): Promise<bigint> {
  return (await publicClient.readContract({
    address: CONTRACT_ADDRESSES.onwardClaims,
    abi: onwardClaimsAbi,
    functionName: "claimableNow",
    args: [userWallet],
  })) as bigint;
}

export async function recordUbiClaim(args: {
  userWallet: Address;
  amount: bigint;
  txRef: `0x${string}`;
}): Promise<`0x${string}`> {
  const { request } = await publicClient.simulateContract({
    account: walletClient.account,
    address: CONTRACT_ADDRESSES.onwardClaims,
    abi: onwardClaimsAbi,
    functionName: "recordUbiClaim",
    args: [args.userWallet, args.amount, args.txRef],
  });
  const txHash = await walletClient.writeContract(request);
  await waitForReceipt(txHash);
  return txHash;
}

export async function getTotalUbiClaimedG(): Promise<number> {
  try {
    const wei = (await publicClient.readContract({
      address: CONTRACT_ADDRESSES.onwardClaims,
      abi: onwardClaimsAbi,
      functionName: "totalUbiClaimedG",
    })) as bigint;
    return Number(wei / 1_000_000_000_000_000_000n);
  } catch (err) {
    console.error("[getTotalUbiClaimedG] read failed", err);
    return 0;
  }
}

const voucherDomain = () => ({
  name: "OnwardClaims",
  version: "1",
  chainId: celo.id,
  verifyingContract: CONTRACT_ADDRESSES.onwardClaims,
});

export async function signClaimVoucher(args: {
  userWallet: Address;
  points: number;
  claimId: Hex;
  deadline: number;
}): Promise<Hex> {
  return walletClient.signTypedData({
    account: walletClient.account,
    domain: voucherDomain(),
    types: {
      Claim: [
        { name: "user", type: "address" },
        { name: "points", type: "uint256" },
        { name: "claimId", type: "bytes32" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "Claim",
    message: {
      user: args.userWallet,
      points: BigInt(args.points),
      claimId: args.claimId,
      deadline: BigInt(args.deadline),
    },
  });
}

export async function signWelcomeVoucher(args: {
  userWallet: Address;
  deadline: number;
}): Promise<Hex> {
  return walletClient.signTypedData({
    account: walletClient.account,
    domain: voucherDomain(),
    types: {
      Welcome: [
        { name: "user", type: "address" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "Welcome",
    message: { user: args.userWallet, deadline: BigInt(args.deadline) },
  });
}

export async function signStreakVoucher(args: {
  userWallet: Address;
  day: number;
  deadline: number;
}): Promise<Hex> {
  return walletClient.signTypedData({
    account: walletClient.account,
    domain: voucherDomain(),
    types: {
      StreakClaim: [
        { name: "user", type: "address" },
        { name: "day", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "StreakClaim",
    message: {
      user: args.userWallet,
      day: BigInt(args.day),
      deadline: BigInt(args.deadline),
    },
  });
}

export async function signPlayerVoucher(args: {
  userWallet: Address;
  deadline: number;
}): Promise<Hex> {
  return walletClient.signTypedData({
    account: walletClient.account,
    domain: voucherDomain(),
    types: {
      JoinPlayers: [
        { name: "user", type: "address" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "JoinPlayers",
    message: { user: args.userWallet, deadline: BigInt(args.deadline) },
  });
}

export async function isPlayerOnchain(userWallet: Address): Promise<boolean> {
  return (await publicClient.readContract({
    address: CONTRACT_ADDRESSES.onwardClaims,
    abi: onwardClaimsAbi,
    functionName: "isPlayer",
    args: [userWallet],
  })) as boolean;
}

export async function isClaimSettled(claimId: Hex): Promise<boolean> {
  return (await publicClient.readContract({
    address: CONTRACT_ADDRESSES.onwardClaims,
    abi: onwardClaimsAbi,
    functionName: "settled",
    args: [claimId],
  })) as boolean;
}

export async function hasClaimedWelcome(userWallet: Address): Promise<boolean> {
  return (await publicClient.readContract({
    address: CONTRACT_ADDRESSES.onwardClaims,
    abi: onwardClaimsAbi,
    functionName: "welcomeClaimed",
    args: [userWallet],
  })) as boolean;
}

export async function getWelcomeReward(): Promise<bigint> {
  return (await publicClient.readContract({
    address: CONTRACT_ADDRESSES.onwardClaims,
    abi: onwardClaimsAbi,
    functionName: "welcomeRewardG",
  })) as bigint;
}

export type TxCheck = "confirmed" | "pending" | "reverted" | "mismatch";

export async function checkClaimsTx(args: {
  txHash: Hex;
  event: "Claimed" | "WelcomeClaimed" | "PlayerJoined";
  userWallet: Address;
  claimId?: Hex;
}): Promise<TxCheck> {
  let receipt;
  try {
    receipt = await publicClient.getTransactionReceipt({ hash: args.txHash });
  } catch {
    return "pending";
  }
  if (receipt.status !== "success") return "reverted";

  const contract = CONTRACT_ADDRESSES.onwardClaims.toLowerCase();
  const user = args.userWallet.toLowerCase();
  // Only the user's own transaction counts, never one our signer sent.
  if (receipt.from.toLowerCase() !== user) return "mismatch";
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== contract) continue;
    try {
      const decoded = decodeEventLog({
        abi: onwardClaimsAbi,
        data: log.data,
        topics: log.topics,
      });
      if (decoded.eventName !== args.event) continue;
      const a = decoded.args as { user?: string; claimId?: string };
      if (a.user?.toLowerCase() !== user) continue;
      if (
        args.claimId &&
        a.claimId?.toLowerCase() !== args.claimId.toLowerCase()
      ) {
        continue;
      }
      return "confirmed";
    } catch {
      // not one of ours
    }
  }
  return "mismatch";
}

let reserveCache: { value: bigint; at: number } | null = null;

export async function getReserveBalance(): Promise<bigint> {
  if (reserveCache && Date.now() - reserveCache.at < 30_000)
    return reserveCache.value;
  const value = (await publicClient.readContract({
    address: CONTRACT_ADDRESSES.onwardClaims,
    abi: onwardClaimsAbi,
    functionName: "reserveBalance",
  })) as bigint;
  reserveCache = { value, at: Date.now() };
  return value;
}

export async function getReserveG(): Promise<number | null> {
  try {
    return Number((await getReserveBalance()) / 10n ** 18n);
  } catch {
    return null;
  }
}
