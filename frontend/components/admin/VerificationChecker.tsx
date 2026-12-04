"use client";

import { useState } from "react";
import { usePublicClient } from "wagmi";
import { celo } from "wagmi/chains";
import { isAddress, type Address, type PublicClient } from "viem";
import { Loader2, ShieldCheck, ShieldX, X } from "lucide-react";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";
import { onwardClaimsAdminAbi } from "@/hooks/admin/useClaimsAdmin";

type CheckResult = {
  address: string;
  valid: boolean;
  verified: boolean | null; // null = couldn't read
  error?: string;
};


async function checkOne(
  client: PublicClient,
  addr: string,
): Promise<CheckResult> {
  if (!isAddress(addr)) {
    return { address: addr, valid: false, verified: null };
  }
  try {
    const verified = (await client.readContract({
      address: CONTRACT_ADDRESSES.onwardClaims,
      abi: onwardClaimsAdminAbi,
      functionName: "isVerified",
      args: [addr as Address],
    })) as boolean;
    return { address: addr, valid: true, verified };
  } catch (err) {
    return {
      address: addr,
      valid: true,
      verified: null,
      error: err instanceof Error ? err.message : "read failed",
    };
  }
}

export function VerificationChecker() {
  const publicClient = usePublicClient({ chainId: celo.id });
  const [mode, setMode] = useState<"single" | "bulk">("single");
  const [single, setSingle] = useState("");
  const [bulk, setBulk] = useState("");
  const [results, setResults] = useState<CheckResult[]>([]);
  const [loading, setLoading] = useState(false);

  const runSingle = async () => {
    const addr = single.trim();
    if (!addr || !publicClient) return;
    setLoading(true);
    setResults([await checkOne(publicClient, addr)]);
    setLoading(false);
  };

  const runBulk = async () => {
    // Accept newline, comma or space separated addresses.
    const addrs = bulk
      .split(/[\s,]+/)
      .map((a) => a.trim())
      .filter(Boolean);
    if (addrs.length === 0 || !publicClient) return;
    setLoading(true);
    setResults([]);
    // Sequential with a tiny gap so we don't hammer the RPC.
    const out: CheckResult[] = [];
    for (const a of addrs) {
      out.push(await checkOne(publicClient, a));
      setResults([...out]);
      await new Promise((r) => setTimeout(r, 120));
    }
    setLoading(false);
  };

  const verifiedCount = results.filter((r) => r.verified === true).length;

  return (
    <div className="rounded-2xl bg-paper p-5 shadow-sm">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="display text-[18px] font-bold text-indigo">
          Check verification
        </h2>
        <div className="flex rounded-lg bg-canvas-warm p-0.5">
          <button
            onClick={() => setMode("single")}
            className={`rounded-md px-3 py-1 text-[12px] font-bold transition ${
              mode === "single"
                ? "bg-paper text-indigo shadow-sm"
                : "text-fg-soft"
            }`}
          >
            Single
          </button>
          <button
            onClick={() => setMode("bulk")}
            className={`rounded-md px-3 py-1 text-[12px] font-bold transition ${
              mode === "bulk"
                ? "bg-paper text-indigo shadow-sm"
                : "text-fg-soft"
            }`}
          >
            Bulk
          </button>
        </div>
      </div>

      {mode === "single" ? (
        <div className="flex gap-2">
          <input
            value={single}
            onChange={(e) => setSingle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && runSingle()}
            placeholder="0x… wallet address"
            className="flex-1 rounded-xl border border-shadow/40 bg-canvas px-3.5 py-2.5 font-mono text-[13px] text-indigo outline-none focus:border-indigo"
          />
          <button
            onClick={runSingle}
            disabled={loading || !single.trim()}
            className="rounded-xl bg-indigo px-5 py-2.5 text-[13px] font-bold text-cream transition hover:bg-indigo/90 disabled:opacity-50"
          >
            {loading ? (
              <Loader2 size={15} className="animate-spin" strokeWidth={2.8} />
            ) : (
              "Check"
            )}
          </button>
        </div>
      ) : (
        <div className="space-y-2">
          <textarea
            value={bulk}
            onChange={(e) => setBulk(e.target.value)}
            placeholder="Paste addresses, one per line (or comma-separated)"
            rows={5}
            className="w-full resize-y rounded-xl border border-shadow/40 bg-canvas px-3.5 py-2.5 font-mono text-[12px] text-indigo outline-none focus:border-indigo"
          />
          <button
            onClick={runBulk}
            disabled={loading || !bulk.trim()}
            className="w-full rounded-xl bg-indigo py-2.5 text-[13px] font-bold text-cream transition hover:bg-indigo/90 disabled:opacity-50"
          >
            {loading ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 size={15} className="animate-spin" strokeWidth={2.8} />
                Checking… ({results.length})
              </span>
            ) : (
              "Check all"
            )}
          </button>
        </div>
      )}

      {results.length > 0 && (
        <div className="mt-4">
          {results.length > 1 && (
            <div className="mb-2 text-[12px] font-semibold text-fg-soft">
              {verifiedCount} of {results.length} verified
            </div>
          )}
          <div className="max-h-[320px] space-y-1.5 overflow-y-auto">
            {results.map((r, i) => (
              <div
                key={`${r.address}-${i}`}
                className="flex items-center justify-between gap-3 rounded-xl bg-canvas-warm px-3.5 py-2.5"
              >
                <span className="truncate font-mono text-[12px] text-indigo">
                  {r.address}
                </span>
                {!r.valid ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-fg-soft">
                    <X size={13} strokeWidth={2.8} /> invalid
                  </span>
                ) : r.verified === null ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-mustard">
                    couldn&apos;t read
                  </span>
                ) : r.verified ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-forest">
                    <ShieldCheck size={14} strokeWidth={2.8} /> verified
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-bold text-terracotta">
                    <ShieldX size={14} strokeWidth={2.8} /> not verified
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
