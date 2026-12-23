"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { Gift, Loader2, PartyPopper, X } from "lucide-react";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import { useIdentityContext } from "@/contexts/IdentityContext";
import { NO_FEE_MESSAGE } from "@/constants/links";
import { FeeHelpLink } from "@/components/shared/FeeHelpLink";
import {
  NoGasError,
  confirmUntilDone,
  useOnwardClaimsTx,
} from "@/hooks/useOnwardClaimsTx";

export type WelcomeState = {
  state: "none" | "offered" | "claimed" | "expired";
  amount_g: number | null;
  expires_at: string | null;
  reserve_low?: boolean;
};

type Step = "idle" | "working" | "done" | "error";

export const welcomeQueryKey = (address?: string) =>
  ["welcome", address ?? "anon"] as const;

export const WELCOME_OPEN_EVENT = "onward:open-welcome";

export function timeLeft(iso: string | null | undefined, now: number) {
  if (!iso) return null;
  const ms = Date.parse(iso) - now;
  if (ms <= 0) return null;
  const mins = Math.max(1, Math.floor(ms / 60_000));
  const h = Math.floor(mins / 60);
  return h > 0 ? `${h}h ${mins % 60}m` : `${mins}m`;
}

export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export function WelcomeReward() {
  const pathname = usePathname();
  const authFetch = useAuthFetch();
  const queryClient = useQueryClient();
  const { address } = useConnection();
  const { isVerified, status: identityStatus } = useIdentityContext();
  const tx = useOnwardClaimsTx();

  const [sawUnverified, setSawUnverified] = useState(false);
  if (identityStatus === "not_verified" && !sawUnverified)
    setSawUnverified(true);
  const justVerified = sawUnverified && isVerified;

  const { data } = useQuery({
    queryKey: welcomeQueryKey(address),
    queryFn: async (): Promise<WelcomeState> => {
      const res = await authFetch("/api/welcome");
      if (!res.ok) return { state: "none", amount_g: null, expires_at: null };
      return (await res.json()) as WelcomeState;
    },
    enabled: Boolean(address) && isVerified,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
   
    refetchInterval: (query) =>
      justVerified &&
      query.state.data?.state === "none" &&
      query.state.dataUpdateCount < 30
        ? 20_000
        : false,
  });

  const [dismissedOn, setDismissedOn] = useState<string | null>(null);
  const dismissed = dismissedOn === pathname;
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState<Step>("idle");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const now = useNow();
  const left = timeLeft(data?.expires_at, now);

  const offered =
    data?.state === "offered" && Boolean(left) && !pathname.startsWith("/play");

  useEffect(() => {
    if (!offered || dismissed || visible) return;
    const id = setTimeout(() => setVisible(true), 1200);
    return () => clearTimeout(id);
  }, [offered, dismissed, visible]);

  useEffect(() => {
    const open = () => {
      setDismissedOn(null);
      setVisible(true);
    };
    window.addEventListener(WELCOME_OPEN_EVENT, open);
    return () => window.removeEventListener(WELCOME_OPEN_EVENT, open);
  }, []);

  const close = () => {
    if (step === "working") return;
    setVisible(false);
    setDismissedOn(pathname);
    if (step === "done") {
      void queryClient.invalidateQueries({ queryKey: ["welcome"] });
      void queryClient.invalidateQueries({ queryKey: ["milestones"] });
    }
  };

  const claim = async () => {
    setStep("working");
    setError("");
    try {
      setStatus("Getting your reward ready...");
      const vRes = await authFetch("/api/welcome/voucher", { method: "POST" });
      const v = (await vRes.json().catch(() => ({}))) as {
        deadline?: number;
        signature?: `0x${string}`;
        error?: string;
      };
      if (!vRes.ok || !v.signature || !v.deadline)
        throw new Error(v.error ?? "Couldn't prepare your reward.");

      setStatus("Confirm in your wallet...");
      const hash = await tx.send(
        "claimWelcome",
        [BigInt(v.deadline), v.signature],
        "welcome",
      );

      setStatus("Waiting for Celo to confirm...");
      await tx.wait(hash);
      const confirm = await confirmUntilDone(
        authFetch,
        "/api/welcome/confirm",
        { tx_hash: hash },
      );
      if (confirm.status !== 200 && confirm.status !== 202) {
        throw new Error(
          typeof confirm.data.error === "string"
            ? confirm.data.error
            : "The claim didn't go through.",
        );
      }
      setStep("done");
    } catch (err) {
      setStep("error");
      setError(
        err instanceof NoGasError
          ? NO_FEE_MESSAGE
          : err instanceof Error && err.message.length < 160
            ? err.message
            : "Something went wrong. Please try again.",
      );
    }
  };

  if (!visible || !data || data.state !== "offered") {
    if (!(visible && step === "done")) return null;
  }

  const amount = data?.amount_g ?? 300;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-indigo/40 p-4 backdrop-blur-[2px] sm:items-center"
      onClick={close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] animate-fade-up rounded-3xl bg-white p-5 shadow-[0_18px_50px_-18px_rgba(27,19,59,0.35)] sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-forest-tint text-forest">
            {step === "done" ? (
              <PartyPopper size={20} strokeWidth={2.4} />
            ) : (
              <Gift size={20} strokeWidth={2.4} />
            )}
          </div>
          {step !== "working" && (
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              className="rounded-full p-1.5 text-fg-soft transition hover:bg-canvas-warm hover:text-indigo focus-visible:outline-2 focus-visible:outline-indigo"
            >
              <X size={18} />
            </button>
          )}
        </div>

        {step === "done" ? (
          <>
            <h2
              id="welcome-title"
              className="mt-4 font-display text-[22px] font-bold leading-tight text-indigo"
            >
              {amount} G$ is in your wallet
            </h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-fg-soft">
              Welcome to Onward. Keep learning daily to earn more.
            </p>
            <button
              type="button"
              onClick={close}
              className="mt-5 w-full rounded-xl bg-indigo px-4 py-3 text-[14px] font-bold text-paper transition hover:bg-indigo/90 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
            >
              Continue
            </button>
          </>
        ) : (
          <>
            <h2
              id="welcome-title"
              className="mt-4 font-display text-[22px] font-bold leading-tight text-indigo"
            >
              You&apos;re verified. Claim {amount} G$
            </h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-fg-soft">
              A welcome gift for verifying on Onward. It goes straight to your
              wallet.
            </p>
            {left && (
              <p className="mt-3 inline-flex rounded-full bg-terracotta/10 px-3 py-1 text-[12.5px] font-bold text-terracotta">
                Closes in {left}. Claim it now as G$.
              </p>
            )}

            {step === "working" && (
              <p className="mt-4 flex items-center gap-2 text-[13px] font-semibold text-indigo">
                <Loader2 size={15} className="animate-spin" /> {status}
              </p>
            )}
            {data?.reserve_low && step !== "working" && (
              <p className="mt-4 rounded-xl bg-mustard-tint px-3 py-2 text-[13px] text-indigo">
                The reward pool is being topped up. Your reward stays open, so
                check back soon.
              </p>
            )}
            {step === "error" && (
              <p className="mt-4 text-[13px] text-terracotta">
                {error}
                <FeeHelpLink message={error} />
              </p>
            )}

            <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
              <button
                type="button"
                autoFocus
                onClick={claim}
                disabled={step === "working" || Boolean(data?.reserve_low)}
                className="flex flex-1 items-center justify-center rounded-xl bg-indigo px-4 py-3 text-[14px] font-bold text-paper transition hover:bg-indigo/90 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:bg-indigo/50"
              >
                {step === "error" ? "Try again" : `Claim ${amount} G$`}
              </button>
              {step !== "working" && (
                <button
                  type="button"
                  onClick={close}
                  className="flex flex-1 items-center justify-center rounded-xl border-2 border-indigo/15 px-4 py-3 text-[14px] font-bold text-indigo transition hover:border-indigo/30 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
                >
                  Later
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
