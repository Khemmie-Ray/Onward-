"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import {
  NoGasError,
  confirmUntilDone,
  isUserRejection,
  useOnwardClaimsTx,
} from "@/hooks/useOnwardClaimsTx";

export type JoinResult =
  | { ok: true; txHash: string | null; pointsPaid: number }
  | { ok: false; error: string };

export function useJoinPlayers() {
  const authFetch = useAuthFetch();
  const queryClient = useQueryClient();
  const tx = useOnwardClaimsTx();
  const [joining, setJoining] = useState(false);

  const join = useCallback(async (): Promise<JoinResult> => {
    setJoining(true);
    try {
      const res = await authFetch("/api/play/player/voucher", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        joined?: boolean;
        points_paid?: number;
        voucher?: { deadline: number; signature: `0x${string}` };
      };
      if (!res.ok) return { ok: false, error: data.error ?? "Try again soon." };
      if (data.joined)
        return { ok: true, txHash: null, pointsPaid: data.points_paid ?? 0 };
      if (!data.voucher) return { ok: false, error: "Try again soon." };

      let hash: `0x${string}`;
      try {
        hash = await tx.send(
          "joinPlayers",
          [BigInt(data.voucher.deadline), data.voucher.signature],
          "player",
        );
      } catch (err) {
        if (isUserRejection(err))
          return {
            ok: false,
            error: "You cancelled. Tap Claim when you're ready.",
          };
        if (err instanceof NoGasError)
          return {
            ok: false,
            error:
              "We couldn't cover the network fee right now. Your points are saved, so try again later.",
          };
        return {
          ok: false,
          error: "Your wallet couldn't send it. Tap Claim to try again.",
        };
      }

      await tx.wait(hash);
      const confirm = await confirmUntilDone(
        authFetch,
        "/api/play/player/confirm",
        { tx_hash: hash },
      );
      if (confirm.status === 200)
        return {
          ok: true,
          txHash: hash,
          pointsPaid: Number(confirm.data.points_paid ?? 0),
        };
      if (confirm.status === 202)
        return {
          ok: false,
          error:
            "Your claim is still confirming. Your points will show up shortly.",
        };
      return {
        ok: false,
        error: (confirm.data.error as string) ?? "Try again in a moment.",
      };
    } catch {
      return { ok: false, error: "Something went wrong. Try again." };
    } finally {
      setJoining(false);
      void queryClient.invalidateQueries({ queryKey: ["play", "player"] });
      void queryClient.invalidateQueries({ queryKey: ["points"] });
    }
  }, [authFetch, tx, queryClient]);

  return { join, joining };
}
