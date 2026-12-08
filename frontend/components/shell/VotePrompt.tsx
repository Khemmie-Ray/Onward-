"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useConnection } from "wagmi";
import type { Address } from "viem";
import { Vote, X } from "lucide-react";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import { useIdentityContext } from "@/contexts/IdentityContext";
import { Ballot } from "@/components/shell/VoterCard";
import { HOME_ROUTE } from "@/lib/nav/routes";
import {
  welcomeQueryKey,
  type WelcomeState,
} from "@/components/shell/WelcomeReward";

const MIN_GAP_MS = 24 * 60 * 60 * 1000;
const MAX_PER_EPOCH = 3;
const SHOW_AFTER_MS = 4000;
const CALM_PATHS = [HOME_ROUTE, "/wallet", "/profile", "/board"];

type PromptReason =
  | "not_voted"
  | "not_joined"
  | "no_vote_this_epoch"
  | "preview";
type PromptData = { show: boolean; reason: string; epoch: number | null };
type Seen = { count: number; last: number };

const seenKey = (address: string, epoch: number) =>
  `onward_vote_prompt:${address.toLowerCase()}:${epoch}`;

function readSeen(key: string): Seen {
  try {
    const saved = JSON.parse(
      localStorage.getItem(key) ?? "null",
    ) as Seen | null;
    if (
      saved &&
      typeof saved.count === "number" &&
      typeof saved.last === "number"
    )
      return saved;
  } catch {
    // storage blocked: treat as never seen
  }
  return { count: 0, last: 0 };
}

function markSeen(key: string) {
  try {
    const seen = readSeen(key);
    localStorage.setItem(
      key,
      JSON.stringify({ count: seen.count + 1, last: Date.now() }),
    );
  } catch {
    // storage blocked: the prompt may show again next visit
  }
}

export function VotePrompt() {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const preview = params.get("vote-preview") === "1";
  const authFetch = useAuthFetch();
  const queryClient = useQueryClient();
  const { address } = useConnection();
  const { isVerified } = useIdentityContext();

  const calm = CALM_PATHS.includes(pathname);
  const { data } = useQuery({
    queryKey: ["flowstate", "prompt", address ?? "anon"],
    queryFn: async (): Promise<PromptData> => {
      const res = await authFetch("/api/flowstate/prompt");
      if (!res.ok) return { show: false, reason: "error", epoch: null };
      return (await res.json()) as PromptData;
    },
    enabled: Boolean(address) && isVerified && calm && !preview,
    staleTime: 10 * 60_000,
    refetchOnWindowFocus: false,
  });

  const [open, setOpen] = useState<PromptReason | null>(null);
  const [voting, setVoting] = useState(false);

  const [dismissed, setDismissed] = useState(false);
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    if (open || dismissed || !address || !calm) return;
   
    const welcome = queryClient.getQueryData<WelcomeState>(
      welcomeQueryKey(address),
    );
    if (!preview && welcome?.state === "offered") return;

    let reason: PromptReason | null = null;
    let key: string | null = null;
    if (preview) {
      reason = "preview";
    } else if (data?.show && data.epoch) {
      key = seenKey(address, data.epoch);
      const seen = readSeen(key);
      const due =
        seen.count < MAX_PER_EPOCH && Date.now() - seen.last >= MIN_GAP_MS;
      if (due) reason = data.reason as PromptReason;
    }
    if (!reason) return;

    const id = setTimeout(
      () => {
        if (key) markSeen(key);
        keyRef.current = key;
        setOpen(reason);
      },
      preview ? 500 : SHOW_AFTER_MS,
    );
    return () => clearTimeout(id);
  }, [data, address, calm, preview, open, dismissed, queryClient]);

  const close = () => {
    setOpen(null);
    setVoting(false);
    setDismissed(true);
    
    if (preview) {
      const rest = new URLSearchParams(params.toString());
      rest.delete("vote-preview");
      const query = rest.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, {
        scroll: false,
      });
    }

    void queryClient.invalidateQueries({ queryKey: ["flowstate", "prompt"] });
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // close only changes state setters and the query client, both stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open || !address) return null;

  const body =
    open === "no_vote_this_epoch"
      ? "A new voting round has started. Give Onward your votes again so we can keep lessons free."
      : "Verified GoodDollar members decide how builder funding is shared. Your vote is free and helps keep Onward free to learn on.";

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-indigo/40 p-4 backdrop-blur-[2px] sm:items-center"
      onClick={voting ? undefined : close}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vote-prompt-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[420px] animate-fade-up rounded-3xl bg-white p-5 shadow-[0_18px_50px_-18px_rgba(27,19,59,0.35)] sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-mustard-tint text-indigo">
            <Vote size={20} strokeWidth={2.4} />
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="rounded-full p-1.5 text-fg-soft transition hover:bg-canvas-warm hover:text-indigo focus-visible:outline-2 focus-visible:outline-indigo"
          >
            <X size={18} />
          </button>
        </div>

        <h2
          id="vote-prompt-title"
          className="mt-4 font-display text-[22px] font-bold leading-tight text-indigo"
        >
          Support Onward with your vote
        </h2>

        {voting ? (
          <div className="mt-4">
            <Ballot address={address as Address} />
            <button
              type="button"
              onClick={close}
              className="mt-3 w-full rounded-xl px-4 py-2 text-[12.5px] font-semibold text-fg-soft transition hover:text-indigo focus-visible:outline-2 focus-visible:outline-indigo"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            <p className="mt-2 text-[13.5px] leading-relaxed text-fg-soft">
              {body}
            </p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row-reverse">
              <button
                type="button"
                autoFocus
                onClick={() => setVoting(true)}
                className="flex flex-1 items-center justify-center rounded-xl bg-indigo px-4 py-3 text-[14px] font-bold text-paper transition hover:bg-indigo/90 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
              >
                Vote
              </button>
              <button
                type="button"
                onClick={close}
                className="flex flex-1 items-center justify-center rounded-xl border-2 border-indigo/15 px-4 py-3 text-[14px] font-bold text-indigo transition hover:border-indigo/30 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
              >
                Not now
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
