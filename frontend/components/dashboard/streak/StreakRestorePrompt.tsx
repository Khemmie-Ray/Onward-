"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Flame, Loader2 } from "lucide-react";
import { useConnection } from "wagmi";
import { toast } from "sonner";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import {
  useRestorePrice,
  useClaimsAllowance,
} from "@/hooks/useStreakProtection";
import {
  GDOLLAR_TARGET,
  isUserRejection,
  txErrorMessage,
  useOnwardClaimsTx,
} from "@/hooks/useOnwardClaimsTx";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";

type Status =
  | { restorable: false }
  | {
      restorable: true;
      missed_days: string[];
      price: number;
      is_first_restore?: boolean;
      current_streak: number;
    };

const SUBSEQUENT_PRICE = 200;

export function StreakRestorePrompt({
  onRestore,
}: {
  onRestore?: (args: { price: number; missedDays: string[] }) => Promise<void>;
}) {
  const authFetch = useAuthFetch();
  const qc = useQueryClient();
  const { address: caipAddress } = useConnection();
  const address = caipAddress?.split(":").pop()?.toLowerCase() as
    | `0x${string}`
    | undefined;

  const [step, setStep] = useState<
    "idle" | "approving" | "restoring" | "finishing"
  >("idle");
  const tx = useOnwardClaimsTx();

  const { data, isLoading, refetch } = useQuery<Status>({
    queryKey: ["streak", "restore-status"],
    queryFn: async () => {
      const res = await authFetch("/api/streak/restore-status");
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
  });

  const { restorePrice } = useRestorePrice(address, !!address);
  const { allowance, refetch: refetchAllowance } = useClaimsAllowance(
    address,
    !!address,
  );
  const busy = step !== "idle";

  if (isLoading || !data || !data.restorable) return null;

  // One flow from tap to done: approve G$ if needed, pay, then record it.
  const handleRestore = async () => {
    if (!address) {
      toast.error("Connect your wallet first");
      return;
    }
    if (busy) return;
    const paidDay = data.missed_days[0];
    const { price, missed_days } = data;
    const id = toast.loading("Getting your restore ready…");
    try {
      const fresh = (await refetchAllowance()).data as bigint | undefined;
      if ((fresh ?? allowance) < restorePrice) {
        setStep("approving");
        toast.loading("Approve the G$ spend in your wallet…", { id });
        const approveHash = await tx.send(
          "approve",
          [CONTRACT_ADDRESSES.onwardClaims, restorePrice],
          "restore",
          GDOLLAR_TARGET,
        );
        toast.loading("Confirming approval…", { id });
        if (!(await tx.wait(approveHash)))
          throw new Error("The approval didn't go through.");
        void refetchAllowance();
      }

      setStep("restoring");
      toast.loading("Confirm the restore payment…", { id });
      const hash = await tx.send("restoreStreak", [], "restore");
      toast.loading("Restoring your streak…", { id });
      if (!(await tx.wait(hash)))
        throw new Error("The restore payment didn't go through.");

      // Paid on-chain; now record it. A failure here is not a lost payment.
      setStep("finishing");
      let recordError: string | null = null;
      try {
        const res = await authFetch("/api/streak/restore", {
          method: "POST",
          body: JSON.stringify({ txHash: hash, day: paidDay }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) recordError = json.error ?? "Restore failed";
      } catch (e) {
        recordError = e instanceof Error ? e.message : "Network error";
      }
      if (recordError) {
        toast.error("Restore couldn't be completed", {
          id,
          description: recordError,
        });
        return;
      }

      toast.success("Streak restored", {
        id,
        description: "Your streak is back. Keep it going.",
      });
      await Promise.all([
        refetch(),
        qc.invalidateQueries({ queryKey: ["streak", "rewards"] }),
        qc.invalidateQueries({ queryKey: ["streak", "status", "verify"] }),
        qc.invalidateQueries({ queryKey: ["streak", "restore-status"] }),
      ]);
      if (onRestore) await onRestore({ price, missedDays: missed_days });
    } catch (err) {
      const rejected = isUserRejection(err);
      toast.error(rejected ? "Cancelled" : "Restore failed", {
        id,
        description: rejected
          ? undefined
          : txErrorMessage(err) || "Please try again.",
      });
    } finally {
      setStep("idle");
    }
  };

  const label =
    step === "approving"
      ? "Approve…"
      : step === "restoring"
        ? "Restoring…"
        : step === "finishing"
          ? "Finishing…"
          : `Restore for ${data.price} G$`;

  return (
    <div className="rounded-2xl bg-paper p-4 shadow-[0_2px_10px_rgba(31,58,110,0.05)]">
      <div className="mb-2 flex items-center gap-2.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-terracotta-tint text-terracotta">
          <Flame size={18} strokeWidth={2.5} />
        </div>
        <div className="min-w-0">
          <div className="text-[14px] font-bold text-indigo">
            Restore streak
          </div>
          <div className="text-[11.5px] text-fg-soft">
            Next restore: {SUBSEQUENT_PRICE} G$
          </div>
        </div>
      </div>

      <p className="mb-3 text-[12px] leading-snug text-fg-soft">
        Missed a day? Bring your streak back if the gap is within the last 2
        days.
      </p>

      <button
        onClick={handleRestore}
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-full bg-indigo py-2.5 text-[12.5px] font-bold text-cream transition hover:bg-indigo/90 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? (
          <Loader2 size={14} strokeWidth={2.8} className="animate-spin" />
        ) : (
          label
        )}
      </button>
    </div>
  );
}
