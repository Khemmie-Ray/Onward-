"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import { Award, Loader2, Wallet } from "lucide-react";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import { useCollectBadge } from "@/hooks/useCollectBadge";
import { FeeHelpLink } from "@/components/shared/FeeHelpLink";

type Uncollected = {
  slug: string;
  title: string;
  completed_at: string;
  points_held?: number;
};

export function UncollectedBadges({
  onCollected,
}: {
  onCollected?: () => void;
}) {
  const authFetch = useAuthFetch();
  const { address } = useConnection();
  const queryClient = useQueryClient();
  const { collect, collecting } = useCollectBadge();
  const [errors, setErrors] = useState<Record<string, string>>({});

  const { data } = useQuery({
    queryKey: ["badges", "uncollected", address ?? "anon"],
    queryFn: async (): Promise<Uncollected[]> => {
      const res = await authFetch("/api/badges/uncollected");
      if (!res.ok) return [];
      return ((await res.json()) as { badges: Uncollected[] }).badges;
    },
    enabled: Boolean(address),
    staleTime: 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });

  if (!data || data.length === 0) return null;
  const waiting = data.reduce((sum, b) => sum + (b.points_held ?? 0), 0);

  const onCollect = async (slug: string) => {
    setErrors((e) => ({ ...e, [slug]: "" }));
    const result = await collect(slug);
    if (result.ok) {
      await queryClient.invalidateQueries({
        queryKey: ["badges", "uncollected"],
      });
      onCollected?.();
    } else {
      setErrors((e) => ({ ...e, [slug]: result.error }));
    }
  };

  return (
    <section className="mb-5 rounded-[18px] border-2 border-mustard/40 bg-mustard/10 p-4">
      <div className="flex items-center gap-2">
        <Award size={16} strokeWidth={2.5} className="text-indigo" />
        <h3 className="text-[14px] font-bold text-indigo">
          {data.length} {data.length === 1 ? "badge" : "badges"} to collect
        </h3>
      </div>
      <p className="mt-1 text-[12.5px] text-fg-soft">
        Mint each badge to your wallet. We cover the network fee.
        {waiting > 0 && ` ${waiting} points arrive as you collect them.`}
      </p>
      <ul className="mt-3 flex flex-col gap-2">
        {data.map((b) => (
          <li
            key={b.slug}
            className="flex flex-col gap-2 rounded-xl bg-paper p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="truncate text-[13.5px] font-semibold text-indigo">
                {b.title}
              </p>
              {(b.points_held ?? 0) > 0 && (
                <p className="text-[12px] font-semibold text-forest">
                  +{b.points_held} points waiting
                </p>
              )}
              {errors[b.slug] && (
                <p className="text-[12px] text-terracotta">
                  {errors[b.slug]}
                  <FeeHelpLink message={errors[b.slug]} />
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onCollect(b.slug)}
              disabled={collecting !== null}
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full bg-indigo px-4 py-2 text-[12.5px] font-bold text-paper transition hover:bg-indigo/90 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:opacity-60"
            >
              {collecting === b.slug ? (
                <Loader2 size={13} strokeWidth={2.5} className="animate-spin" />
              ) : (
                <Wallet size={13} strokeWidth={2.5} />
              )}
              {collecting === b.slug ? "Collecting…" : "Collect"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
