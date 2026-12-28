"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import type { Address } from "viem";
import { Flame, Snowflake } from "lucide-react";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import { useIdentityContext } from "@/contexts/IdentityContext";
import { useFreezePrice, useFreezesOwned } from "@/hooks/useStreakProtection";

const SHOP_HREF = "/wallet#streak-shop";
const PROTECT_FROM_DAYS = 3;

type RestoreStatus =
  | { restorable: false }
  | { restorable: true; price: number; current_streak: number };

export function StreakNudgeCard() {
  const pathname = usePathname();
  const authFetch = useAuthFetch();
  const { isVerified, isLoading: identityLoading } = useIdentityContext();
  const { address: caipAddress } = useConnection();
  const address = caipAddress?.split(":").pop()?.toLowerCase() as
    | Address
    | undefined;
  const onWallet = pathname === "/wallet" || pathname.startsWith("/wallet/");

  const { data: streakData } = useQuery<{ current_streak: number }>({
    queryKey: ["streak", "rewards"],
    queryFn: async () => {
      const res = await authFetch("/api/streak/status");
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    staleTime: 120_000,
    refetchOnWindowFocus: false,
  });

  const { data: restore } = useQuery<RestoreStatus>({
    queryKey: ["streak", "restore-status"],
    queryFn: async () => {
      const res = await authFetch("/api/streak/restore-status");
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
    enabled: !onWallet,
  });

  const streak = streakData?.current_streak ?? 0;
  const worthProtecting =
    !onWallet && isVerified && !!address && streak >= PROTECT_FROM_DAYS;

  const { freezePrice } = useFreezePrice(worthProtecting);
  const { freezesOwned, isLoading: ownedLoading } = useFreezesOwned(
    address,
    worthProtecting,
  );

  if (onWallet || identityLoading) return null;

  if (restore?.restorable) {
    const lost = restore.current_streak;
    return (
      <Nudge
        tone="restore"
        title={lost > 0 ? `Save your ${lost}-day streak` : "Save your streak"}
        body={`It broke, but you can still restore it for ${restore.price} G$.`}
        cta="Save it"
      />
    );
  }

  if (
    worthProtecting &&
    !ownedLoading &&
    freezesOwned === 0n &&
    freezePrice > 0n
  ) {
    return (
      <Nudge
        tone="protect"
        title={`Protect your ${streak}-day streak`}
        body="A freeze covers one missed day, so a busy day won't break it."
        cta="Get a freeze"
      />
    );
  }

  return null;
}

function Nudge({
  tone,
  title,
  body,
  cta,
}: {
  tone: "restore" | "protect";
  title: string;
  body: string;
  cta: string;
}) {
  const icon =
    tone === "restore" ? (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-terracotta-tint text-terracotta">
        <Flame size={18} strokeWidth={2.5} />
      </div>
    ) : (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-aubergine-tint text-aubergine">
        <Snowflake size={18} strokeWidth={2.5} />
      </div>
    );

  return (
    <div className="w-full rounded-2xl border-2 border-indigo/10 bg-white p-4 shadow-[0_4px_14px_rgba(31,58,110,0.06)]">
      <div className="flex items-center gap-3">
        {icon}
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-bold leading-tight text-indigo">
            {title}
          </p>
          <p className="mt-0.5 text-[11.5px] leading-snug text-fg-soft">
            {body}
          </p>
        </div>
        <Link
          href={SHOP_HREF}
          className="inline-flex shrink-0 items-center rounded-full bg-indigo px-3.5 py-2 text-[11.5px] font-bold text-paper transition hover:bg-indigo/90 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
        >
          {cta}
        </Link>
      </div>
    </div>
  );
}
