import type { Address } from "viem";
import { BaseError, parseEther } from "viem";
import {
  publicClient,
  walletClient,
  waitForReceipt,
} from "@/lib/onchain/badges";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";

const FAUCET_ADDRESS = CONTRACT_ADDRESSES.celoFaucet;

export const MIN_GAS_CELO = parseEther("0.2");

export const DEFAULT_NEED_CELO = parseEther("0.15");

const FAUCET_ABI = [
  {
    name: "canTop",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "_user", type: "address" }],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    name: "topWallet",
    type: "function",
    stateMutability: "nonpayable",
    inputs: [{ name: "_user", type: "address" }],
    outputs: [],
  },
  {
    name: "getToppingAmount",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "_user", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    name: "bans",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

export type GasPrepResult = {
  ready: boolean;
  topped: boolean;
  txHash: `0x${string}` | null;
  balance: bigint;
  reason:
    | "already_sufficient"
    | "topped"
    | "faucet_declined"
    | "faucet_failed"
    | "backup_topped"
    | "backup_failed";
  balanceBefore: bigint;
  detail: string | null;
};

async function declineDetail(
  userWallet: Address,
  balance: bigint,
): Promise<string> {
  try {
    const [bannedUntil, toppingAmount, faucetBalance] = await Promise.all([
      publicClient.readContract({
        address: FAUCET_ADDRESS,
        abi: FAUCET_ABI,
        functionName: "bans",
        args: [userWallet],
      }) as Promise<bigint>,
      publicClient.readContract({
        address: FAUCET_ADDRESS,
        abi: FAUCET_ABI,
        functionName: "getToppingAmount",
        args: [userWallet],
      }) as Promise<bigint>,
      publicClient.getBalance({ address: FAUCET_ADDRESS }),
    ]);
    const now = BigInt(Math.floor(Date.now() / 1000));
    if (bannedUntil > now) {
      return `banned by GoodDollar until ${new Date(Number(bannedUntil) * 1000).toISOString()}`;
    }
    if (faucetBalance < toppingAmount) return "faucet is out of CELO";

    if (balance >= (toppingAmount * 85n) / 100n)
      return "wallet nearly has the topping amount";
    return "daily (3) or weekly top-up limit reached";
  } catch {
    return "declined (reason could not be read)";
  }
}

function errorText(err: unknown): string {
  const text =
    err instanceof BaseError
      ? err.shortMessage
      : err instanceof Error
        ? err.message
        : String(err);
  return text.slice(0, 300);
}

export async function ensureGas(
  userWallet: Address,
  needed: bigint = DEFAULT_NEED_CELO,
): Promise<GasPrepResult> {
  const balance = await publicClient.getBalance({ address: userWallet });

  if (balance >= MIN_GAS_CELO) {
    return {
      ready: true,
      topped: false,
      txHash: null,
      balance,
      reason: "already_sufficient",
      balanceBefore: balance,
      detail: null,
    };
  }

  let eligible: boolean;
  try {
    eligible = (await publicClient.readContract({
      address: FAUCET_ADDRESS,
      abi: FAUCET_ABI,
      functionName: "canTop",
      args: [userWallet],
    })) as boolean;
  } catch (err) {
    console.error("[faucet] canTop failed", err);
    return {
      ready: balance >= needed,
      topped: false,
      txHash: null,
      balance,
      reason: "faucet_failed",
      balanceBefore: balance,
      detail: `could not reach the faucet: ${errorText(err)}`,
    };
  }
  if (!eligible) {
    const enough = balance >= needed;
    return {
      ready: enough,
      topped: false,
      txHash: null,
      balance,
      reason: "faucet_declined",
      balanceBefore: balance,
      detail: `${await declineDetail(userWallet, balance)}${enough ? "; had enough for this action" : ""}`,
    };
  }

  try {
    const { request } = await publicClient.simulateContract({
      account: walletClient.account,
      address: FAUCET_ADDRESS,
      abi: FAUCET_ABI,
      functionName: "topWallet",
      args: [userWallet],
    });
    const txHash = await walletClient.writeContract(request);
    await waitForReceipt(txHash);

    const newBalance = await publicClient.getBalance({ address: userWallet });
    return {
      ready: newBalance >= needed,
      topped: true,
      txHash,
      balance: newBalance,
      reason: "topped",
      balanceBefore: balance,
      detail:
        newBalance >= needed ? null : "topped up but still below what's needed",
    };
  } catch (err) {
    console.error("[faucet] topWallet failed", err);
    return {
      ready: balance >= needed,
      topped: false,
      txHash: null,
      balance,
      reason: "faucet_failed",
      balanceBefore: balance,
      detail: errorText(err),
    };
  }
}

export async function topUpUser(userWallet: Address): Promise<{
  topped: boolean;
  txHash: `0x${string}` | null;
}> {
  const r = await ensureGas(userWallet);
  return { topped: r.topped, txHash: r.txHash };
}
