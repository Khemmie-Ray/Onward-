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

/** Enough for one claim transaction on Celo, with room to spare. */
export const BACKUP_MIN_CELO = parseEther("0.01");
export const BACKUP_TOPUP_CELO = parseEther("0.02");

export const backupGasEnabled = () => Boolean(KEY);

export async function topUpFromGasWallet(
  user: Address,
  balanceBefore: bigint,
): Promise<GasPrepResult> {
  if (!KEY) throw new Error("ONWARD_GAS_WALLET_KEY is not set");
  const client = createWalletClient({
    account: privateKeyToAccount(KEY),
    chain: celo,
    transport: http(RPC),
  });
  try {
    const txHash = await client.sendTransaction({
      to: user,
      value: BACKUP_TOPUP_CELO,
    });
    await waitForReceipt(txHash);
    const balance = await publicClient.getBalance({ address: user });
    return {
      ready: balance >= BACKUP_MIN_CELO,
      topped: true,
      txHash,
      balance,
      reason: "backup_topped",
      balanceBefore,
      detail: "topped up from Onward's gas wallet",
    };
  } catch (err) {
    const detail = err instanceof BaseError ? err.shortMessage : String(err);
    return {
      ready: false,
      topped: false,
      txHash: null,
      balance: balanceBefore,
      reason: "backup_failed",
      balanceBefore,
      detail: detail.slice(0, 300),
    };
  }
}
