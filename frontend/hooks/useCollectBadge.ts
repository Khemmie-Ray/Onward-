"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthFetch } from "@/hooks/useAuthFetch";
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

  const fallback = useCallback(
    async (slug: string, txHash: string | null): Promise<CollectResult> => {
      const { res, data } = await post("/api/badges/fallback", {
        slug,
        tx_hash: txHash,
      });
      return res.ok
        ? { ok: true, txHash: (data.tx_hash as string | null) ?? null }
        : {
            ok: false,
            error:
              (data.error as string) ??
              "Your badge couldn't be minted just now.",
          };
    },
    [post],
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
          if (err instanceof NoGasError) {
            const fb = await fallback(slug, null);
            return fb.ok
              ? fb
              : {
                  ok: false,
                  error:
                    "We couldn't cover the network fee right now. Try again later.",
                };
          }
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
          : await fallback(slug, hash);
      } catch {
        return { ok: false, error: "Something went wrong. Try again." };
      } finally {
        setCollecting(null);
        void queryClient.invalidateQueries({ queryKey: ["badges"] });
        void queryClient.invalidateQueries({ queryKey: ["points"] });
      }
    },
    [post, tx, authFetch, fallback, queryClient],
  );

  return { collect, collecting };
}
