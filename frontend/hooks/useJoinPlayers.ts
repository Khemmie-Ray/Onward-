"use client";

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import { NO_FEE_MESSAGE } from "@/constants/links";
import {
  NoGasError,
  confirmUntilDone,
  isUserRejection,
  useOnwardClaimsTx,
} from "@/hooks/useOnwardClaimsTx";

export type JoinFailReason =
  | "rejected"
  | "no_gas"
  | "not_verified"
  | "pending"
  | "other";

export type JoinResult =
  | { ok: true; txHash: string | null; pointsPaid: number }
  | { ok: false; error: string; reason: JoinFailReason };

type JoinOptions = { noTopUp?: boolean };

let inflight: Promise<JoinResult> | null = null;

export function useJoinPlayers() {
  const authFetch = useAuthFetch();
  const queryClient = useQueryClient();
  const tx = useOnwardClaimsTx();
  const [joining, setJoining] = useState(false);

  const run = useCallback(
    async (opts: JoinOptions): Promise<JoinResult> => {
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
        if (!res.ok)
          return {
            ok: false,
            error: data.error ?? "Try again soon.",
            reason: res.status === 403 ? "not_verified" : "other",
          };
        if (data.joined)
          return { ok: true, txHash: null, pointsPaid: data.points_paid ?? 0 };
        if (!data.voucher)
          return { ok: false, error: "Try again soon.", reason: "other" };

        let hash: `0x${string}`;
        try {
          hash = await tx.send(
            "joinPlayers",
            [BigInt(data.voucher.deadline), data.voucher.signature],
            "player",
            undefined,
            { noTopUp: opts.noTopUp },
          );
        } catch (err) {
          if (isUserRejection(err))
            return {
              ok: false,
              error: "You cancelled. Tap Claim when you're ready.",
              reason: "rejected",
            };
          if (err instanceof NoGasError)
            return { ok: false, error: NO_FEE_MESSAGE, reason: "no_gas" };
          return {
            ok: false,
            error: "Your wallet couldn't send it. Tap Claim to try again.",
            reason: "other",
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
            reason: "pending",
          };
        return {
          ok: false,
          error: (confirm.data.error as string) ?? "Try again in a moment.",
          reason: "other",
        };
      } catch {
        return {
          ok: false,
          error: "Something went wrong. Try again.",
          reason: "other",
        };
      } finally {
        void queryClient.invalidateQueries({ queryKey: ["play", "player"] });
        void queryClient.invalidateQueries({ queryKey: ["points"] });
      }
    },
    [authFetch, tx, queryClient],
  );

  const join = useCallback(
    async (opts: JoinOptions = {}): Promise<JoinResult> => {
      setJoining(true);
      try {
        if (!inflight) {
          inflight = run(opts).finally(() => {
            inflight = null;
          });
        }
        return await inflight;
      } finally {
        setJoining(false);
      }
    },
    [run],
  );

  return { join, joining, canSign: tx.canSign };
}
