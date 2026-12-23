"use client";

import { useQuery } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { ArrowRight, Gift } from "lucide-react";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import { useIdentityContext } from "@/contexts/IdentityContext";
import {
  WELCOME_OPEN_EVENT,
  timeLeft,
  useNow,
  welcomeQueryKey,
  type WelcomeState,
} from "@/components/shell/WelcomeReward";

export function WelcomeBanner() {
  const authFetch = useAuthFetch();
  const { address } = useConnection();
  const { isVerified } = useIdentityContext();
  const now = useNow();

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
  });

  const left = timeLeft(data?.expires_at, now);
  if (data?.state !== "offered" || !left) return null;

  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(WELCOME_OPEN_EVENT))}
      className="mb-5 flex w-full items-center gap-3 rounded-2xl bg-indigo px-4 py-3 text-left text-paper shadow-sm transition hover:bg-indigo/95 active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-paper/15">
        <Gift size={18} strokeWidth={2.4} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13.5px] font-bold">
          Claim your {data.amount_g ?? 300} G$ welcome reward
        </span>
        <span className="block text-[12px] text-paper/80">
          {left} left to claim it in G$.
        </span>
      </span>
      <span className="hidden shrink-0 items-center gap-1 rounded-full bg-paper px-3 py-1.5 text-[12px] font-bold text-indigo sm:inline-flex">
        Claim <ArrowRight size={13} strokeWidth={2.6} />
      </span>
      <ArrowRight size={16} strokeWidth={2.6} className="shrink-0 sm:hidden" />
    </button>
  );
}
