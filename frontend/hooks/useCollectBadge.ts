"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import { NO_FEE_MESSAGE, TELEGRAM_URL } from "@/constants/links";
import {
  BADGES_TARGET,
  NoGasError,
  confirmUntilDone,
  isUserRejection,
  useOnwardClaimsTx,
} from "@/hooks/useOnwardClaimsTx";

export type CollectResult =
  | { ok: true; txHash: string | null }
  | { ok: false; error: string };

export function useCollectBadge() {
  const authFetch = useAuthFetch();
  const queryClient = useQueryClient();
  const tx = useOnwardClaimsTx();
  const [collecting, setCollecting] = useState<string | null>(null);

  const post = useCallback(
    async (url: string, body: Record<string, unknown>) => {
      const res = await authFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return {
        res,
        data: (await res.json().catch(() => ({}))) as Record<string, unknown>,
      };
    },
    [authFetch],
  );

  const collect = useCallback(
    async (slug: string): Promise<CollectResult> => {
      setCollecting(slug);
      try {
        const v = await post("/api/badges/voucher", { slug });
        if (!v.res.ok)
          return {
            ok: false,
            error: (v.data.error as string) ?? "Try again soon.",
          };
        if (v.data.minted === true) return { ok: true, txHash: null };

        const voucher = v.data.voucher as {
          deadline: number;
          signature: `0x${string}`;
        };
        let hash: `0x${string}`;
        try {
          hash = await tx.send(
            "mintWithVoucher",
            [slug, BigInt(voucher.deadline), voucher.signature],
            "badge",
            BADGES_TARGET,
          );
        } catch (err) {
          if (isUserRejection(err)) {
            return {
              ok: false,
              error: "You cancelled. Tap Collect when you're ready.",
            };
          }
          // The learner always mints from their own wallet, so it counts as
          // theirs. If we can't cover the fee, they keep the badge to collect.
          if (err instanceof NoGasError)
            return { ok: false, error: NO_FEE_MESSAGE };
          return {
            ok: false,
            error: "Your wallet couldn't send it. Tap Collect to try again.",
          };
        }

        const mined = await tx.wait(hash);
        const confirm = await confirmUntilDone(
          authFetch,
          "/api/badges/confirm",
          {
            slug,
            tx_hash: hash,
          },
        );
        if (confirm.status === 200 || confirm.status === 202)
          return { ok: true, txHash: hash };
        return mined
          ? { ok: false, error: "Try again in a moment." }
          : {
              ok: false,
              error:
                "Your badge didn't go through. Tap Collect to try again. Your points are still waiting.",
            };
      } catch {
        return { ok: false, error: "Something went wrong. Try again." };
      } finally {
        setCollecting(null);
        void queryClient.invalidateQueries({ queryKey: ["badges"] });
        void queryClient.invalidateQueries({ queryKey: ["points"] });
      }
    },
    [post, tx, authFetch, queryClient],
  );

  return { collect, collecting };
}
