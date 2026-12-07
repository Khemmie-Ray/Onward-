"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Gift, UserCheck, Users } from "lucide-react";
import { useAuthFetch } from "@/hooks/useAuthFetch";

type ReferralData = {
  referral_code: string | null;
  total_referred: number;
  qualified_referrals: number;
  referral_points_earned: number;
  invited_by: string | null;
  claim_until: string | null;
};

export function ReferralCard() {
  const authFetch = useAuthFetch();
  const [data, setData] = useState<ReferralData | null>(null);
  const [copied, setCopied] = useState(false);
  const [code, setCode] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await authFetch("/api/referral");
        if (!res.ok) return;
        const json = (await res.json()) as ReferralData;
        if (!cancelled) setData(json);
      } catch {
        // silent: card just won't render its data
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authFetch]);

  if (!data?.referral_code) return null;

  const handleClaim = async () => {
    if (!code.trim() || claiming) return;
    setClaiming(true);
    setClaimError(null);
    try {
      const res = await authFetch("/api/referral/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        referred_by?: string | null;
      };
      if (!res.ok) {
        setClaimError(json.error ?? "Something went wrong. Please try again.");
        return;
      }
      setData({
        ...data,
        invited_by: json.referred_by ?? "an Onward user",
        claim_until: null,
      });
    } catch {
      setClaimError("Something went wrong. Please try again.");
    } finally {
      setClaiming(false);
    }
  };

  const referralLink = `https://onwardlearn.app/?ref=${data.referral_code}`;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(referralLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="rounded-[18px] bg-mustard p-6 shadow-[0_8px_24px_rgba(224,168,74,0.25)] w-full">
      <div className="relative">
        <div className="flex items-center gap-2 mb-1">
          <Gift size={16} strokeWidth={2.5} className="text-indigo" />
          <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-indigo/80">
            Invite and earn
          </span>
        </div>
        <h3 className="display text-[20px] font-bold text-indigo mb-1">
          Earn 250 points per friend
        </h3>
        <p className="text-[12.5px] text-indigo/70 leading-relaxed mb-4">
          Share your link. When a friend joins, verifies, and completes their
          first activity, you earn 250 points.
        </p>

        <div className="flex items-center gap-2 bg-paper rounded-xl p-2 mb-4">
          <div className="flex-1 min-w-0 px-2">
            <div className="text-[9px] font-bold uppercase tracking-[0.12em] text-indigo/50 mb-0.5">
              Your link
            </div>
            <div className="text-[12px] font-semibold text-indigo truncate">
              onwardlearn.app/?ref={data.referral_code}
            </div>
          </div>
          <button
            onClick={handleCopy}
            className="flex items-center gap-1.5 rounded-lg bg-indigo px-3 py-2 text-[12px] font-bold text-cream hover:bg-indigo/90 transition shrink-0"
          >
            {copied ? (
              <Check size={13} strokeWidth={2.8} />
            ) : (
              <Copy size={13} strokeWidth={2.5} />
            )}
            {copied ? "Copied" : "Copy"}
          </button>
        </div>

        {data.claim_until && !data.invited_by && (
          <div className="mb-4 rounded-xl bg-paper/60 p-3">
            <label
              htmlFor="claim-code"
              className="text-[9px] font-bold uppercase tracking-[0.12em] text-indigo/60"
            >
              Who invited you?
            </label>
            <p className="mt-0.5 text-[12px] text-indigo/70">
              Enter their code so they get credit. You can do this until{" "}
              {new Date(data.claim_until).toLocaleString(undefined, {
                weekday: "short",
                hour: "numeric",
                minute: "2-digit",
              })}
              .
            </p>
            <div className="mt-2 flex gap-2">
              <input
                id="claim-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="e.g. 7KQ2M9XA"
                maxLength={64}
                autoComplete="off"
                className="min-w-0 flex-1 rounded-lg border border-indigo/15 bg-paper px-3 py-2 text-[12px] font-semibold tracking-[0.08em] text-indigo outline-none placeholder:font-normal placeholder:tracking-normal placeholder:text-indigo/40 focus-visible:border-indigo"
              />
              <button
                onClick={handleClaim}
                disabled={!code.trim() || claiming}
                className="shrink-0 rounded-lg bg-indigo px-3 py-2 text-[12px] font-bold text-cream transition hover:bg-indigo/90 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:bg-indigo/40"
              >
                {claiming ? "Adding…" : "Add"}
              </button>
            </div>
            {claimError && (
              <p className="mt-1.5 text-[12px] text-terracotta">{claimError}</p>
            )}
          </div>
        )}

        {data.invited_by && (
          <div className="mb-4 flex items-center gap-2 rounded-xl bg-paper/60 px-3 py-2 text-[12px] font-semibold text-indigo">
            <UserCheck
              size={14}
              strokeWidth={2.5}
              className="shrink-0 text-indigo/70"
            />
            Invited by @{data.invited_by}
          </div>
        )}

        <div className="flex gap-3">
          <div className="flex-1 bg-paper/60 rounded-xl p-3">
            <div className="flex items-center gap-1.5 mb-1">
              <Users size={12} strokeWidth={2.5} className="text-indigo/60" />
              <span className="text-[9px] font-bold uppercase tracking-widest text-indigo/60">
                Referred
              </span>
            </div>
            <div className="display text-[22px] font-bold text-indigo tabular-nums leading-none">
              {data.total_referred}
            </div>
          </div>
          <div className="flex-1 bg-paper/60 rounded-xl p-3">
            <div className="flex items-center gap-1.5 mb-1">
              <Gift size={12} strokeWidth={2.5} className="text-indigo/60" />
              <span className="text-[9px] font-bold uppercase tracking-widest text-indigo/60">
                Points earned
              </span>
            </div>
            <div className="display text-[22px] font-bold text-indigo tabular-nums leading-none">
              {data.referral_points_earned.toLocaleString()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
