import type { Address, Hex } from "viem";
import { publicClient } from "@/lib/onchain/badges";

export async function isRevertedSendFrom(
  wallet: Address,
  contract: Address,
  txHash: unknown,
): Promise<boolean> {
  if (typeof txHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(txHash))
    return false;
  try {
    const receipt = await publicClient.getTransactionReceipt({
      hash: txHash as Hex,
    });
    return (
      receipt.status === "reverted" &&
      receipt.from.toLowerCase() === wallet.toLowerCase() &&
      receipt.to?.toLowerCase() === contract.toLowerCase()
    );
  } catch {
    return false;
  }
}
