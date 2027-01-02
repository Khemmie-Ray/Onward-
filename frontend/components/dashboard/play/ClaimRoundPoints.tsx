"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { celo } from "viem/chains";
import { useWeb3AuthConnect } from "@web3auth/modal/react";
import { WALLET_CONNECTORS } from "@web3auth/modal";
import { Check, ExternalLink, Loader2, Wallet } from "lucide-react";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import { useJoinPlayers, type JoinResult } from "@/hooks/useJoinPlayers";
import { FeeHelpLink } from "@/components/shared/FeeHelpLink";

type PlayerState = { enabled: boolean; listed: boolean; points_held: number };

type WalletKind = "embedded" | "external";

const autoTriedThisVisit = new Set<string>();

function claimAutoAttempt(address: string, kind: WalletKind): boolean {
  const key = address.toLowerCase();
  if (autoTriedThisVisit.has(key)) return false;
  autoTriedThisVisit.add(key);
  if (kind === "embedded") return true;
  const today = new Date().toISOString().slice(0, 10);
  const storageKey = `onward:auto-join:${key}`;
  try {
    if (window.localStorage.getItem(storageKey) === today) return false;
    window.localStorage.setItem(storageKey, today);
  } catch {
    // Storage blocked: the once-per-visit guard above still applies.
  }
  return true;
}

export function ClaimRoundPoints({ className = "" }: { className?: string }) {
  const authFetch = useAuthFetch();
  const { address, chainId } = useConnection();
  const { connectorName } = useWeb3AuthConnect();
  const { join, joining, canSign } = useJoinPlayers();
  const [done, setDone] = useState<{
    txHash: string | null;
    points: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const walletKind: WalletKind | null =
    connectorName === WALLET_CONNECTORS.AUTH
      ? "embedded"
      : connectorName === WALLET_CONNECTORS.METAMASK
        ? "external"
        : null;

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

  const eligible = Boolean(
    data?.enabled && !data.listed && data.points_held > 0,
  );

  useEffect(() => {
    if (!eligible || done || !canSign || !address || !walletKind) return;
    if (walletKind === "external" && chainId !== celo.id) return;
    if (!claimAutoAttempt(address, walletKind)) return;

    const showAutoResult = (result: JoinResult) => {
      if (!mounted.current) return;
      if (result.ok) {
        setDone({ txHash: result.txHash, points: result.pointsPaid });
        return;
      }
      if (result.reason === "rejected") {
        setError("No problem. Tap Claim points whenever you're ready.");
      } else if (result.reason === "pending") {
        setError(result.error);
      } else if (result.reason === "no_gas" && walletKind === "embedded") {
        setError(result.error);
      } else if (result.reason === "other") {
        setError(
          "We couldn't add you automatically. Tap Claim points to try again.",
        );
      }
      // Not verified, or MetaMask without gas: stay quiet, the button handles it.
    };

    void join({ noTopUp: walletKind === "external" }).then(showAutoResult);
  }, [eligible, done, canSign, address, walletKind, chainId, join]);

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
          {joining && walletKind === "external"
            ? "Approve the request in MetaMask to claim them. We cover the network fee."
            : joining
              ? "Adding you to the player list from your wallet…"
              : "Join the player list from your wallet to claim them. We cover the network fee."}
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
