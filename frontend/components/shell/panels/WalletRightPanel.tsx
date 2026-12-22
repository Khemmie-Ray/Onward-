"use client";

import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, KeyRound } from "lucide-react";
import { useMounted } from "@/hooks/useMounted";
import { UBIClaimCard } from "@/components/dashboard/UBIClaimCard";
import { StreakShop } from "@/components/dashboard/streak/StreakShop";
import { WalletDetails } from "@/components/auth/WalletDetails";

export function WalletRightPanel() {
  return (
    <>
      <UBIClaimCard />
      <StreakShop />
      <WalletKeysCard />
    </>
  );
}

function WalletKeysCard() {
  const [open, setOpen] = useState(false);
  const mounted = useMounted();

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, close]);

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-3 rounded-2xl bg-paper p-4 text-left shadow-[0_2px_10px_rgba(31,58,110,0.05)] transition hover:-translate-y-0.5"
      >
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo/10 text-indigo">
          <KeyRound size={18} strokeWidth={2.5} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-bold text-indigo">
            Wallet &amp; keys
          </div>
          <div className="text-[11.5px] text-fg-soft">
            Export your private key
          </div>
        </div>
        <ChevronRight
          size={16}
          strokeWidth={2.5}
          className="shrink-0 text-fg-soft"
        />
      </button>

      {mounted &&
        open &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              aria-hidden
              onClick={close}
              className="absolute inset-0 bg-indigo/70 backdrop-blur-sm"
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Wallet and keys"
              className="relative z-10 max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-3xl bg-canvas shadow-[0_24px_70px_rgba(31,58,110,0.35)]"
            >
              <WalletDetails onBack={close} />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
