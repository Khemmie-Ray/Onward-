import { supabaseAdmin } from "@/lib/supabase/admin";
import type { GasPrepResult } from "@/lib/onchain/faucet";

export const GAS_PURPOSES = [
  "claim",
  "welcome",
  "vote",
  "stake",
  "ubi",
  "freeze",
  "restore",
  "other",
  "badge",
  "streak",
  "player",
] as const;
export type GasPurpose = (typeof GAS_PURPOSES)[number];

export function parseGasPurpose(raw: unknown): GasPurpose {
  return GAS_PURPOSES.includes(raw as GasPurpose)
    ? (raw as GasPurpose)
    : "other";
}

export async function logGasTopup(args: {
  userId: string;
  wallet: string;
  purpose: GasPurpose;
  result: GasPrepResult | null;
  error?: string;
}) {
  const { result } = args;
  const { error } = await supabaseAdmin.from("gas_topups").insert({
    user_id: args.userId,
    wallet: args.wallet.toLowerCase(),
    purpose: args.purpose,
    outcome: result ? result.reason : "error",
    detail: result
      ? result.detail
      : (args.error ?? "unexpected error").slice(0, 300),
    balance_before: result ? result.balanceBefore.toString() : null,
    balance_after: result ? result.balance.toString() : null,
    tx_hash: result?.txHash ?? null,
    ready: result?.ready ?? false,
  });
  if (error) console.error("[gas-log] could not record", error.message);
}
