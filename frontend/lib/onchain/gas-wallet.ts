import {
  BaseError,
  createWalletClient,
  http,
  parseEther,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { celo } from "viem/chains";
import { publicClient, waitForReceipt } from "@/lib/onchain/badges";
import type { GasPrepResult } from "@/lib/onchain/faucet";

const KEY = process.env.ONWARD_GAS_WALLET_KEY as Hex | undefined;
const RPC = process.env.CELO_RPC_URL ?? "https://forno.celo.org";

const TOPUP_TARGET_CELO = parseEther("0.3");
const DAILY_BUDGET = parseEther("3");
export const GAS_WALLET_LOW_CELO = parseEther("20");
const GAS_PER_TX = parseEther("0.1");
const MOVED_OUT_MARGIN = parseEther("0.02");

export const topUpAmount = (balance: bigint) =>
  balance >= TOPUP_TARGET_CELO ? 0n : TOPUP_TARGET_CELO - balance;

export const backupGasEnabled = () => Boolean(KEY);

export type TopupHistoryRow = {
  outcome: string;
  detail: string | null;
  balance_before: string | null;
  balance_after: string | null;
  created_at: string;
};

type BackupDecision =
  | { allowed: true; nonce: number }
  | { allowed: false; reason: string; movedOut?: boolean };

export async function decideBackup(args: {
  wallet: Address;
  balance: bigint;
  needed: bigint;
  history: TopupHistoryRow[];
  todaySent: bigint;
}): Promise<BackupDecision> {
  const { wallet, balance, needed, history, todaySent } = args;

  if (history.some((r) => r.detail?.startsWith("refused: moved out"))) {
    return {
      allowed: false,
      reason: "moved out an earlier top-up",
      movedOut: true,
    };
  }
  if (balance >= needed) {
    return { allowed: false, reason: "wallet already has enough CELO" };
  }

  const topped = history
    .filter((r) => r.outcome === "backup_topped")
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  const last = topped[0];
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  if (last && Date.parse(last.created_at) >= midnight.getTime()) {
    return { allowed: false, reason: "daily limit (1 top-up a day)" };
  }
  if (todaySent + topUpAmount(balance) > DAILY_BUDGET) {
    console.warn("[gas-wallet] daily budget reached", {
      todaySent: todaySent.toString(),
    });
    return { allowed: false, reason: "daily budget (3 CELO) reached" };
  }

  const nonce = await publicClient.getTransactionCount({ address: wallet });

  const lastNonce = last?.detail?.match(/nonce=(\d+)/)?.[1];
  if (last && lastNonce && last.balance_after) {
    const txsSince = BigInt(Math.max(0, nonce - Number(lastNonce)));
    const couldHaveSpent = txsSince * GAS_PER_TX;
    if (
      balance + couldHaveSpent + MOVED_OUT_MARGIN <
      BigInt(last.balance_after)
    ) {
      return {
        allowed: false,
        reason: `moved out an earlier top-up (${txsSince} transactions since)`,
        movedOut: true,
      };
    }
  }

  return { allowed: true, nonce };
}

export async function gasWalletStatus(): Promise<{
  address: Address;
  balance: bigint;
} | null> {
  if (!KEY) return null;
  const address = privateKeyToAccount(KEY).address;
  const balance = await publicClient.getBalance({ address });
  return { address, balance };
}

const inFlight = new Set<string>();

export async function topUpFromGasWallet(
  user: Address,
  balanceBefore: bigint,
  nonce: number,
  needed: bigint,
): Promise<GasPrepResult> {
  const failed = (detail: string): GasPrepResult => ({
    ready: false,
    topped: false,
    txHash: null,
    balance: balanceBefore,
    reason: "backup_failed",
    balanceBefore,
    detail: detail.slice(0, 300),
  });
  if (!KEY) return failed("refused: ONWARD_GAS_WALLET_KEY is not set");

  const key = user.toLowerCase();
  if (inFlight.has(key))
    return failed("refused: a top-up is already in progress");
  inFlight.add(key);

  try {
    const account = privateKeyToAccount(KEY);
    const amount = topUpAmount(balanceBefore);
    if (amount === 0n) return failed("refused: wallet already at the target");
    const own = await publicClient.getBalance({ address: account.address });
    if (own < GAS_WALLET_LOW_CELO) {
      console.warn("[gas-wallet] below the low mark", {
        balance: own.toString(),
      });
    }
    if (own < amount + parseEther("0.01")) {
      console.error("[gas-wallet] Onward's gas wallet is low", account.address);
      return failed("refused: Onward's gas wallet is low");
    }
    const client = createWalletClient({
      account,
      chain: celo,
      transport: http(RPC),
    });
    const txHash = await client.sendTransaction({
      to: user,
      value: amount,
    });
    await waitForReceipt(txHash);
    const balance = await publicClient.getBalance({ address: user });
    return {
      ready: balance >= needed,
      topped: true,
      txHash,
      balance,
      reason: "backup_topped",
      balanceBefore,
      detail: `topped up from Onward's gas wallet; nonce=${nonce}`,
    };
  } catch (err) {
    const detail = err instanceof BaseError ? err.shortMessage : String(err);
    return failed(detail);
  } finally {
    inFlight.delete(key);
  }
}
