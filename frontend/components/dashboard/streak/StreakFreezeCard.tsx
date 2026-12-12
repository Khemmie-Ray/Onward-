"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Snowflake, Loader2, Check } from "lucide-react";
import { formatUnits } from "viem";
import { useConnection } from "wagmi";
import { toast } from "sonner";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import {
  useFreezePrice,
  useFreezesOwned,
  useClaimsAllowance,
} from "@/hooks/useStreakProtection";
import {
  GDOLLAR_TARGET,
  isUserRejection,
  txErrorMessage,
  useOnwardClaimsTx,
} from "@/hooks/useOnwardClaimsTx";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";

export function StreakFreezeCard() {
  const authFetch = useAuthFetch();
  const { address: caipAddress } = useConnection();
  const address = caipAddress?.split(":").pop()?.toLowerCase() as
    | `0x${string}`
    | undefined;
  const [step, setStep] = useState<"idle" | "approving" | "buying">("idle");
  const busy = step !== "idle";
  const tx = useOnwardClaimsTx();

  const { data: statusData } = useQuery<{ is_verified: boolean }>({
    queryKey: ["streak", "status", "verify"],
    queryFn: async () => {
      const res = await authFetch("/api/streak/status");
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
  const isVerified = statusData?.is_verified === true;

  const { freezePrice } = useFreezePrice();
  const { freezesOwned, refetch: refetchOwned } = useFreezesOwned(
    address,
    !!address,
  );
  const { allowance, refetch: refetchAllowance } = useClaimsAllowance(
    address,
    !!address,
  );
  const owned = Number(freezesOwned);
  const alreadyOwns = owned > 0;
  const priceDisabled = freezePrice === 0n; 

  // One flow from tap to done: approve G$ if needed, then buy the freeze.
  const handleBuy = async () => {
    if (alreadyOwns || busy) return;
    const id = toast.loading("Getting your freeze ready…");
    try {
      const fresh = (await refetchAllowance()).data as bigint | undefined;
      if ((fresh ?? allowance) < freezePrice) {
        setStep("approving");
        toast.loading("Approve the G$ spend in your wallet…", { id });
        const approveHash = await tx.send(
          "approve",
          [CONTRACT_ADDRESSES.onwardClaims, freezePrice],
          "freeze",
          GDOLLAR_TARGET,
        );
        toast.loading("Confirming approval…", { id });
        if (!(await tx.wait(approveHash)))
          throw new Error("The approval didn't go through.");
        void refetchAllowance();
      }

      setStep("buying");
      toast.loading("Confirm the freeze purchase…", { id });
      const hash = await tx.send("buyFreeze", [], "freeze");
      toast.loading("Buying your freeze…", { id });
      if (!(await tx.wait(hash)))
        throw new Error("The purchase didn't go through.");

      void refetchOwned();
      authFetch("/api/streak/freeze-armed", { method: "POST" }).catch(() => {});
      toast.success("Streak freeze active", {
        id,
        description: "A missed day won't break your streak now.",
      });
    } catch (err) {
      const rejected = isUserRejection(err);
      toast.error(rejected ? "Cancelled" : "Purchase failed", {
        id,
        description: rejected
          ? undefined
          : txErrorMessage(err) || "Please try again.",
      });
    } finally {
      setStep("idle");
    }
  };

  const priceLabel = priceDisabled ? "[price]" : formatUnits(freezePrice, 18);
  const label =
    step === "approving"
      ? "Approve G$…"
      : step === "buying"
        ? "Buying…"
        : priceDisabled
          ? "Coming soon"
          : `Buy a freeze · ${priceLabel} G$`;

  return (
    <div className="rounded-2xl bg-paper p-4 shadow-[0_2px_10px_rgba(31,58,110,0.05)]">
      <div className="mb-2 flex items-center gap-2.5">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-aubergine-tint text-aubergine">
          <Snowflake size={18} strokeWidth={2.5} />
        </div>
        <div className="min-w-0">
          <div className="text-[14px] font-bold text-indigo">Freeze streak</div>
          <div className="text-[11.5px] text-fg-soft">
            You own {owned} freeze{owned === 1 ? "" : "s"}
          </div>
        </div>
      </div>

      <p className="mb-3 text-[12px] leading-snug text-fg-soft">
        Buy ahead. A freeze covers one missed day so your streak stays alive.
      </p>

      {alreadyOwns ? (
        <div className="flex items-center justify-center gap-1.5 rounded-full bg-forest/10 py-2.5 text-[12.5px] font-bold text-forest">
          <Check size={14} strokeWidth={3} /> Freeze owned
        </div>
      ) : !isVerified ? (
        <div className="rounded-full bg-canvas-warm py-2.5 text-center text-[12px] font-semibold text-fg-soft">
          Verify to buy a freeze
        </div>
      ) : (
        <button
          onClick={handleBuy}
          disabled={busy || priceDisabled}
          className="flex w-full items-center justify-center gap-2 rounded-full border-2 border-indigo py-2.5 text-[12.5px] font-bold text-indigo transition hover:bg-indigo hover:text-cream disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? (
            <Loader2 size={14} strokeWidth={2.8} className="animate-spin" />
          ) : (
            label
          )}
        </button>
      )}
    </div>
  );
}
