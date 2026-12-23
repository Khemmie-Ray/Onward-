"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { Check, ExternalLink, Loader2, Wallet } from "lucide-react";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import { useJoinPlayers } from "@/hooks/useJoinPlayers";
import { FeeHelpLink } from "@/components/shared/FeeHelpLink";

type PlayerState = { enabled: boolean; listed: boolean; points_held: number };

export function ClaimRoundPoints({ className = "" }: { className?: string }) {
  const authFetch = useAuthFetch();
  const { address } = useConnection();
  const { join, joining } = useJoinPlayers();
  const [done, setDone] = useState<{
    txHash: string | null;
    points: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["play", "player", address ?? "anon"],
    queryFn: async (): Promise<PlayerState | null> => {
      const res = await authFetch("/api/play/player");
      return res.ok ? ((await res.json()) as PlayerState) : null;
    },
    enabled: Boolean(address),
    staleTime: 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });

  const onClaim = async () => {
    setError(null);
    const result = await join();
    if (result.ok)
      setDone({ txHash: result.txHash, points: result.pointsPaid });
    else setError(result.error);
  };

  if (done) {
    return (
      <div
        className={`flex flex-wrap items-center gap-2 rounded-xl bg-forest-tint px-3 py-2.5 text-[12.5px] text-forest ${className}`}
      >
        <Check size={14} strokeWidth={3} />
        <span className="font-semibold">
          {done.points > 0
            ? `+${done.points} points added.`
            : "Points claimed."}{" "}
          You&apos;re on the player list.
        </span>
        {done.txHash && (
          <a
            href={`https://celoscan.io/tx/${done.txHash}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-bold hover:opacity-80"
          >
            View <ExternalLink size={11} strokeWidth={2.5} />
          </a>
        )}
      </div>
    );
  }

  if (!data?.enabled || data.listed || data.points_held <= 0) return null;

  return (
    <div
      className={`flex flex-col gap-2 rounded-xl border-2 border-mustard/40 bg-mustard/10 p-3 sm:flex-row sm:items-center sm:justify-between ${className}`}
    >
      <div className="min-w-0">
        <p className="text-[13px] font-bold text-indigo">
          +{data.points_held} points waiting
        </p>
        <p className="text-[12px] text-fg-soft">
          Join the player list from your wallet to claim them. We cover the
          network fee.
        </p>
        {error && (
          <p className="mt-1 text-[12px] font-semibold text-terracotta">
            {error}
            <FeeHelpLink message={error} />
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onClaim}
        disabled={joining}
        className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1.5 rounded-full bg-indigo px-4 text-[12.5px] font-bold text-paper transition hover:bg-indigo/90 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:opacity-60"
      >
        {joining ? (
          <Loader2 size={13} strokeWidth={2.5} className="animate-spin" />
        ) : (
          <Wallet size={13} strokeWidth={2.5} />
        )}
        {joining ? "Claiming…" : "Claim points"}
      </button>
    </div>
  );
}
