"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import {
  NoGasError,
  confirmUntilDone,
  isUserRejection,
  useOnwardClaimsTx,
} from "@/hooks/useOnwardClaimsTx";

export const CLAIM_TIERS = [100, 200, 500] as const;
export type ClaimTier = (typeof CLAIM_TIERS)[number];

type ClaimStatus = {
  points_balance: number;
  claimable_g: number;
  reserve_low?: boolean;
  open_claim?: { points: number; expires_at: string } | null;
};

type Voucher = {
  claim_row_id: string;
  points: number;
  claim_id: `0x${string}`;
  deadline: number;
  signature: `0x${string}`;
  resumed?: boolean;
};

export function useClaim() {
  const authFetch = useAuthFetch();
  const tx = useOnwardClaimsTx();

  const [status, setStatus] = useState<ClaimStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [lastTx, setLastTx] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const res = await authFetch("/api/claims/status");
      if (res.ok) {
        setStatus((await res.json()) as ClaimStatus);
      }
    } catch {
      // leave prior status; UI shows a soft error state
    } finally {
      setLoadingStatus(false);
    }
  }, [authFetch]);

  useEffect(() => {
    const id = setTimeout(() => {
      void refresh();
    }, 0);
    return () => clearTimeout(id);
  }, [refresh]);

  const canClaimTier = useCallback(
    (tier: ClaimTier): boolean => {
      if (!status) return false;
      return status.points_balance >= tier && status.claimable_g >= tier;
    },
    [status],
  );

  const fallback = useCallback(
    async (rowId: string, txHash: string) => {
      const res = await authFetch("/api/claims/fallback", {
        method: "POST",
        body: JSON.stringify({ claim_row_id: rowId, tx_hash: txHash }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        tx_hash?: string | null;
        g_amount?: number;
        error?: string;
      };
      return res.ok && data.ok ? data : { error: data.error };
    },
    [authFetch],
  );

  const claim = useCallback(
    async (tier: ClaimTier): Promise<boolean> => {
      if (claiming) return false;
      setClaiming(true);

      const toastId = toast.loading(`Converting ${tier} points to G$...`, {
        description: "Confirm in your wallet. This can take a moment.",
      });
      const done = async (txHash: string | null | undefined, g: number) => {
        if (txHash) setLastTx(txHash);
        toast.success(`Claimed ${g} G$`, {
          id: toastId,
          description: "Sent to your wallet.",
        });
        await refresh();
        return true;
      };
      const failed = (message?: string) => {
        toast.error(
          message ?? "Claim couldn't be completed. Your points are safe.",
          {
            id: toastId,
            description: undefined,
          },
        );
        void refresh();
        return false;
      };

      try {
        const vRes = await authFetch("/api/claims/voucher", {
          method: "POST",
          body: JSON.stringify({ points: tier }),
        });
        const voucher = (await vRes.json().catch(() => ({}))) as Voucher & {
          error?: string;
        };
        if (!vRes.ok) return failed(voucher.error);
        if (voucher.resumed) {
          toast.loading(
            `Finishing your earlier claim of ${voucher.points} points...`,
            {
              id: toastId,
              description: "Confirm in your wallet.",
            },
          );
        }

        let hash: `0x${string}`;
        try {
          hash = await tx.send(
            "claim",
            [
              BigInt(voucher.points),
              voucher.claim_id,
              BigInt(voucher.deadline),
              voucher.signature,
            ],
            "claim",
          );
        } catch (err) {
          if (isUserRejection(err)) {
            return failed(
              "You cancelled the claim. It's saved: tap Finish claim to send it from your wallet.",
            );
          }
          if (err instanceof NoGasError) {
            return failed(
              "We couldn't cover the network fee right now. Your points are safe. Try again later.",
            );
          }
          return failed(
            "Your wallet couldn't send the claim. Tap Claim to try again. Your points are safe.",
          );
        }

        setLastTx(hash);
        const mined = await tx.wait(hash);
        const confirm = await confirmUntilDone(
          authFetch,
          "/api/claims/confirm",
          {
            claim_row_id: voucher.claim_row_id,
            tx_hash: hash,
          },
        );
        if (confirm.status === 200)
          return done(hash, Number(confirm.data.g_amount) || tier);
        if (confirm.status === 202) {
          toast.success("Claim sent", {
            id: toastId,
            description:
              "It's still confirming on Celo. Your G$ will arrive shortly.",
          });
          await refresh();
          return true;
        }
        if (!mined) {
          const fb = await fallback(voucher.claim_row_id, hash);
          return "error" in fb
            ? failed(fb.error)
            : done(fb.tx_hash, fb.g_amount ?? tier);
        }
        return failed(
          typeof confirm.data.error === "string"
            ? confirm.data.error
            : undefined,
        );
      } catch {
        return failed("Something went wrong. Your points are safe.");
      } finally {
        setClaiming(false);
      }
    },
    [authFetch, claiming, refresh, tx, fallback],
  );

  return {
    status,
    loadingStatus,
    claiming,
    lastTx,
    canClaimTier,
    claim,
    refresh,
  };
}
