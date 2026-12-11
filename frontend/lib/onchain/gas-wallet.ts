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

const BACKUP_TOPUP_CELO = parseEther("0.2");
const BACKUP_NEED_CELO = parseEther("0.02");

const DAY_MS = 24 * 60 * 60 * 1000;
const ONE_PER_MS = 7 * DAY_MS; 
const WINDOW_MS = 30 * DAY_MS; 
const MAX_IN_WINDOW = 2;
const LIFETIME_MAX = parseEther("1"); 
const DAILY_BUDGET = parseEther("3"); 
const GAS_PER_TX = parseEther("0.01");
const MOVED_OUT_MARGIN = parseEther("0.02");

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

const sent = (r: TopupHistoryRow) => {
  const before = BigInt(r.balance_before ?? "0");
  const after = BigInt(r.balance_after ?? "0");
  return after > before ? after - before : 0n;
};

export async function decideBackup(args: {
  wallet: Address;
  balance: bigint;
  history: TopupHistoryRow[];
  todaySent: bigint;
}): Promise<BackupDecision> {
  const { wallet, balance, history, todaySent } = args;
  const now = Date.now();

  if (history.some((r) => r.detail?.startsWith("refused: moved out"))) {
    return {
      allowed: false,
      reason: "moved out an earlier top-up",
      movedOut: true,
    };
  }
  if (balance >= BACKUP_NEED_CELO) {
    return { allowed: false, reason: "wallet already has enough CELO" };
  }

  const topped = history
    .filter((r) => r.outcome === "backup_topped")
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

  const last = topped[0];
  if (last && now - Date.parse(last.created_at) < ONE_PER_MS) {
    return { allowed: false, reason: "weekly limit (1 top-up every 7 days)" };
  }
  const inWindow = topped.filter(
    (r) => now - Date.parse(r.created_at) < WINDOW_MS,
  );
  if (inWindow.length >= MAX_IN_WINDOW) {
    return { allowed: false, reason: "monthly limit (2 top-ups in 30 days)" };
  }
  const lifetime = topped.reduce((s, r) => s + sent(r), 0n);
  if (lifetime + BACKUP_TOPUP_CELO > LIFETIME_MAX) {
    return { allowed: false, reason: "lifetime limit (1 CELO) reached" };
  }
  if (todaySent + BACKUP_TOPUP_CELO > DAILY_BUDGET) {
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

const inFlight = new Set<string>();

export async function topUpFromGasWallet(
  user: Address,
  balanceBefore: bigint,
  nonce: number,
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
    const own = await publicClient.getBalance({ address: account.address });
    if (own < BACKUP_TOPUP_CELO + parseEther("0.01")) {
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
      value: BACKUP_TOPUP_CELO,
    });
    await waitForReceipt(txHash);
    const balance = await publicClient.getBalance({ address: user });
    return {
      ready: balance >= BACKUP_NEED_CELO,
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
