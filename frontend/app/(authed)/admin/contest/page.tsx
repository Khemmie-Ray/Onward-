"use client";

import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import { useReadContract } from "wagmi";
import { useIsAdmin } from "@/hooks/admin/useIsAdmin";
import { onwardClaimsAdminAbi } from "@/hooks/admin/useClaimsAdmin";
import { ContestPayout } from "@/components/admin/ContestPayout";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";
import { useAuthFetch } from "@/hooks/useAuthFetch";

type SnapshotRow = {
  user_id: string;
  display_name: string;
  wallet_address: string;
  rank: number;
};

export default function AdminContestPage() {
  const { isAdmin, ready } = useIsAdmin();
  const authFetch = useAuthFetch();

  const [winners, setWinners] = useState<SnapshotRow[]>([]);
  const [loadingWinners, setLoadingWinners] = useState(true);

  const { data: reserveWei, refetch: refetchReserve } = useReadContract({
    address: CONTRACT_ADDRESSES.onwardClaims,
    abi: onwardClaimsAdminAbi,
    functionName: "reserveBalance",
  });
  const reserveG =
    reserveWei !== undefined
      ? Number(formatUnits(reserveWei as bigint, 18))
      : null;

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await authFetch("/api/admin/contest-winners");
        if (!res.ok) return;
        const json = (await res.json()) as { winners: SnapshotRow[] };
        if (!cancelled) setWinners(json.winners.slice(0, 31));
      } catch {
        // leave empty; UI shows the empty state
      } finally {
        if (!cancelled) setLoadingWinners(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAdmin, authFetch]);

  if (!ready) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-[13px] text-fg-soft">
        Loading…
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <p className="text-[14px] text-fg-soft">
          Connect your admin wallet to manage contest payouts.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <header className="mb-6">
        <span className="text-[11px] font-bold uppercase tracking-wider text-terracotta">
          Admin · Contest
        </span>
        <h1 className="display mt-1 text-[28px] font-bold text-indigo">
          Contest payout
        </h1>
        <p className="mt-1 text-[13px] text-fg-soft">
          Enter each winner&apos;s G$ amount, review, then pay in one batch from
          the connected owner wallet.
        </p>
      </header>

      {loadingWinners ? (
        <div className="rounded-2xl bg-paper p-8 text-center text-[13px] text-fg-soft shadow-sm">
          Loading…
        </div>
      ) : (
        <>
          {winners.length === 0 && (
            <p className="mb-3 text-[12px] text-fg-soft">
              No frozen snapshot found, so the &quot;From snapshot&quot; prefill
              is empty. You can still enter recipients manually or upload a CSV.
            </p>
          )}
          <ContestPayout
            snapshotWinners={winners}
            reserveG={reserveG}
            onPaid={() => refetchReserve()}
          />
        </>
      )}
    </div>
  );
}
