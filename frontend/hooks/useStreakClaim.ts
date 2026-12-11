"use client";

import { useCallback } from "react";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import {
  NoGasError,
  confirmUntilDone,
  isUserRejection,
  useOnwardClaimsTx,
} from "@/hooks/useOnwardClaimsTx";

export function useStreakClaim() {
  const authFetch = useAuthFetch();
  const tx = useOnwardClaimsTx();

  const post = useCallback(
    async (body: Record<string, unknown>) => {
      const res = await authFetch("/api/streak/claim", {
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
    async (day: number, txHash: string) => {
      const { res, data } = await post({
        day,
        fallback: true,
        tx_hash: txHash,
      });
      if (!res.ok && res.status !== 202) {
        throw new Error(
          (data.error as string) ??
            "We couldn't release this reward. Please try again.",
        );
      }
      return data;
    },
    [post],
  );

  return useCallback(
    async (day: number) => {
      const v = await post({ day, self: true });
      if (!v.res.ok) {
        throw new Error(
          (v.data.error as string) ??
            "We couldn't release this reward. Please try again.",
        );
      }
      const voucher = v.data.voucher as
        | { deadline: number; signature: `0x${string}` }
        | undefined;
      if (!voucher) return v.data;

      let hash: `0x${string}`;
      try {
        hash = await tx.send(
          "streakClaimWithVoucher",
          [BigInt(day), BigInt(voucher.deadline), voucher.signature],
          "streak",
        );
      } catch (err) {
        throw new Error(
          isUserRejection(err)
            ? "You cancelled. Tap Claim when you're ready to finish it from your wallet."
            : err instanceof NoGasError
              ? "We couldn't cover the network fee right now. Try again later."
              : "Your wallet couldn't send it. Tap Claim to try again.",
        );
      }

      const mined = await tx.wait(hash);
      const confirm = await confirmUntilDone(authFetch, "/api/streak/confirm", {
        day,
        tx_hash: hash,
      });
      if (confirm.status === 200 || confirm.status === 202)
        return { ok: true, tx_hash: hash };
      if (!mined) return fallback(day, hash);
      throw new Error(
        "We couldn't confirm the reward yet. Check back in a minute.",
      );
    },
    [post, tx, authFetch, fallback],
  );
}
