"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useConnection,
  useWriteContract,
  useWaitForTransactionReceipt,
} from "wagmi";
import { parseUnits, isAddress, keccak256, toBytes, type Address } from "viem";
import {
  AlertTriangle,
  Check,
  Loader2,
  Plus,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";
import {
  onwardClaimsAdminAbi,
  useIsClaimsOwner,
} from "@/hooks/admin/useClaimsAdmin";
import { useAuthFetch } from "@/hooks/useAuthFetch";

type Row = {
  id: string;
  address: string;
  amountG: string;
  label?: string;
  userId?: string | null;
  rank?: number | null;
};

type InputTab = "manual" | "csv" | "prefill";

let rowSeq = 0;
const newRow = (partial?: Partial<Row>): Row => ({
  id: `r${rowSeq++}`,
  address: "",
  amountG: "",
  ...partial,
});

export function ContestPayout({
  snapshotWinners,
  reserveG,
  onPaid,
}: {
  snapshotWinners?: Array<{
    user_id: string;
    wallet_address: string;
    display_name: string;
    rank: number;
  }>;
  reserveG: number | null;
  onPaid?: () => void;
}) {
  const { address } = useConnection();
  const { isOwner, owner, isLoading: ownerLoading } = useIsClaimsOwner(address);

  const [tab, setTab] = useState<InputTab>("manual");
  const [rows, setRows] = useState<Row[]>([newRow(), newRow()]);
  const [reference, setReference] = useState("contest-2026-08");
  const [stage, setStage] = useState<"edit" | "review">("edit");
  const [csvError, setCsvError] = useState<string | null>(null);

  const {
    writeContract,
    data: txHash,
    isPending,
    error: writeError,
    reset,
  } = useWriteContract();
  const { isLoading: confirming, isSuccess: confirmed } =
    useWaitForTransactionReceipt({ hash: txHash });

  const authFetch = useAuthFetch();

  // Recording state. The onchain batch has no double-pay guard, so the
  // contest_payouts row IS the guard and the source for the public board's
  // per-player amount, address, and tx hash. We record right after the batch
  // confirms. If that POST fails, the batch has still landed onchain, so we
  // surface a retry rather than losing the receipt.
  type RecordState = "idle" | "recording" | "recorded" | "failed";
  const [recordState, setRecordState] = useState<RecordState>("idle");
  const [recordError, setRecordError] = useState<string | null>(null);
  // Rows are captured at pay time because `rows` is cleared on Done.
  const paidSnapshot = useRef<Row[]>([]);
  // Guards the record effect against re-firing on re-render.
  const recordedFor = useRef<string | null>(null);

  const recordPayout = async (hash: string, paidRows: Row[]) => {
    setRecordState("recording");
    setRecordError(null);
    try {
      const res = await authFetch("/api/admin/contest/record-payout", {
        method: "POST",
        body: JSON.stringify({
          board: "play",
          batch_ref: reference,
          tx_hash: hash,
          recipients: paidRows.map((r) => ({
            wallet_address: r.address,
            amount_g: r.amountG,
            user_id: r.userId ?? null,
            rank: r.rank ?? null,
          })),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
          already_paid?: boolean;
        } | null;
        // A unique-index violation means this contest/board/wallet was already
        // recorded. The record exists, so treat it as done rather than failed.
        if (res.status === 409 && body?.already_paid) {
          setRecordState("recorded");
          return;
        }
        throw new Error(body?.error ?? `Record failed (${res.status})`);
      }
      setRecordState("recorded");
    } catch (err) {
      setRecordError(err instanceof Error ? err.message : "Record failed");
      setRecordState("failed");
    }
  };

  useEffect(() => {
    if (!confirmed || !txHash) return;
    if (recordedFor.current === txHash) return;
    recordedFor.current = txHash;
    void recordPayout(txHash, paidSnapshot.current);
    // recordPayout closes over `reference`, which is fixed by review stage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmed, txHash]);

  const updateRow = (id: string, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const addRow = () => setRows((prev) => [...prev, newRow()]);
  const removeRow = (id: string) =>
    setRows((prev) =>
      prev.length > 1 ? prev.filter((r) => r.id !== id) : prev,
    );

  const setAmount = (id: string, value: string) => {
    if (value !== "" && !/^\d*\.?\d*$/.test(value)) return;
    updateRow(id, { amountG: value });
  };

  const loadPrefill = () => {
    if (!snapshotWinners || snapshotWinners.length === 0) return;
    setRows(
      snapshotWinners.map((w) =>
        newRow({
          address: w.wallet_address,
          label: `#${w.rank} ${w.display_name}`,
          userId: w.user_id,
          rank: w.rank,
        }),
      ),
    );
  };

  const handleCsv = async (file: File) => {
    setCsvError(null);
    try {
      const text = await file.text();
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const parsed: Row[] = [];
      for (const line of lines) {
        const [addr, amt] = line.split(/[,;\t]/).map((s) => s.trim());
        if (!addr) continue;
        if (!isAddress(addr) && parsed.length === 0) continue; // skip header
        parsed.push(newRow({ address: addr, amountG: amt ?? "" }));
      }
      if (parsed.length === 0) {
        setCsvError("No valid rows found. Expected: address,amount per line.");
        return;
      }
      setRows(parsed);
      setTab("manual");
    } catch {
      setCsvError("Couldn't read that file.");
    }
  };

  const payable = useMemo(
    () =>
      rows.filter(
        (r) =>
          isAddress(r.address) && r.amountG !== "" && Number(r.amountG) > 0,
      ),
    [rows],
  );
  const totalG = useMemo(
    () => payable.reduce((s, r) => s + Number(r.amountG), 0),
    [payable],
  );
  const invalidRows = rows.filter(
    (r) => r.address !== "" && !isAddress(r.address),
  );
  const reserveShort = reserveG !== null && totalG > reserveG;
  const cannotSign = !ownerLoading && !isOwner;

  const handlePay = () => {
    // Capture exactly what is being paid so the record survives the Done reset.
    paidSnapshot.current = payable;
    const recipients = payable.map((r) => r.address as Address);
    const amounts = payable.map((r) => parseUnits(r.amountG, 18));
    const ref = keccak256(toBytes(reference));
    writeContract({
      address: CONTRACT_ADDRESSES.onwardClaims,
      abi: onwardClaimsAdminAbi,
      functionName: "batchContestReward",
      args: [recipients, amounts, ref],
    });
  };

  if (confirmed) {
    return (
      <div className="rounded-2xl bg-paper p-6 text-center shadow-sm">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-forest/15">
          <Check size={24} className="text-forest" strokeWidth={2.5} />
        </div>
        <h3 className="display text-[20px] font-bold text-indigo">
          Payout sent
        </h3>
        <p className="mt-1 text-[13px] text-fg-soft">
          Paid {payable.length} recipients, {totalG.toLocaleString()} G$ total.
        </p>
        {txHash && (
          <a
            href={`https://celoscan.io/tx/${txHash}`}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-block text-[12px] font-semibold text-indigo underline"
          >
            View transaction
          </a>
        )}

        {recordState === "recording" && (
          <p className="mt-3 inline-flex items-center gap-1.5 text-[12px] text-fg-soft">
            <Loader2 size={13} className="animate-spin" strokeWidth={2.5} />
            Recording payout…
          </p>
        )}
        {recordState === "recorded" && (
          <p className="mt-3 text-[12px] font-semibold text-forest">
            Recorded. The leaderboard will now show each amount and address.
          </p>
        )}
        {recordState === "failed" && (
          <div className="mt-3 rounded-xl bg-terracotta/10 p-3 text-left">
            <p className="text-[12px] font-semibold text-terracotta">
              The batch was sent, but recording it failed.
            </p>
            <p className="mt-0.5 text-[11.5px] text-fg-soft">
              The funds went out. Retry so the leaderboard and the double-pay
              guard have the record.
              {recordError ? ` (${recordError})` : ""}
            </p>
            <button
              onClick={() => {
                if (txHash) void recordPayout(txHash, paidSnapshot.current);
              }}
              className="mt-2 rounded-lg bg-terracotta px-3 py-1.5 text-[12px] font-bold text-cream"
            >
              Retry recording
            </button>
          </div>
        )}

        <div className="mt-4">
          <button
            disabled={recordState === "recording"}
            onClick={() => {
              reset();
              recordedFor.current = null;
              setRecordState("idle");
              setRecordError(null);
              setStage("edit");
              setRows([newRow(), newRow()]);
              onPaid?.();
            }}
            className="rounded-xl bg-canvas-warm px-4 py-2 text-[12px] font-bold text-indigo disabled:opacity-50"
          >
            Done
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {cannotSign && (
        <div className="flex items-start gap-3 rounded-xl bg-mustard/15 p-4">
          <AlertTriangle
            size={18}
            className="mt-0.5 shrink-0 text-mustard"
            strokeWidth={2.5}
          />
          <div className="text-[12.5px] text-indigo">
            You&apos;re connected as an admin, but only the claims contract
            owner can sign payouts. Connect the owner wallet
            {owner ? ` (${owner.slice(0, 6)}\u2026${owner.slice(-4)})` : ""} to
            pay.
          </div>
        </div>
      )}

      {stage === "edit" && (
        <>
          <div className="flex gap-1 rounded-xl bg-canvas-warm p-1">
            {(
              [
                ["manual", "Enter manually"],
                ["csv", "Upload CSV"],
                ["prefill", "From snapshot"],
              ] as [InputTab, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => {
                  setTab(key);
                  if (key === "prefill") loadPrefill();
                }}
                disabled={key === "prefill" && !snapshotWinners?.length}
                className={`flex-1 rounded-lg py-2 text-[12.5px] font-bold transition disabled:opacity-40 ${
                  tab === key
                    ? "bg-paper text-indigo shadow-sm"
                    : "text-fg-soft"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === "csv" ? (
            <div className="rounded-2xl border border-dashed border-shadow/50 bg-paper p-6 text-center">
              <Upload
                size={22}
                className="mx-auto mb-2 text-fg-soft"
                strokeWidth={2}
              />
              <p className="text-[13px] font-semibold text-indigo">
                Upload a CSV
              </p>
              <p className="mb-3 mt-0.5 text-[11.5px] text-fg-soft">
                One recipient per line: address,amount
              </p>
              <label className="inline-block cursor-pointer rounded-xl bg-indigo px-4 py-2 text-[12px] font-bold text-cream transition hover:bg-indigo/90">
                Choose file
                <input
                  type="file"
                  accept=".csv,text/csv,text/plain"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleCsv(f);
                  }}
                />
              </label>
              {csvError && (
                <p className="mt-2 text-[12px] font-semibold text-terracotta">
                  {csvError}
                </p>
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-paper p-4 shadow-sm">
              <div className="mb-2 grid grid-cols-[1fr_120px_36px] gap-2 px-1 text-[10px] font-bold uppercase tracking-wider text-fg-soft">
                <span>Address</span>
                <span className="text-right">G$ amount</span>
                <span />
              </div>
              <div className="max-h-[420px] space-y-2 overflow-y-auto">
                {rows.map((r) => {
                  const bad = r.address !== "" && !isAddress(r.address);
                  return (
                    <div
                      key={r.id}
                      className="grid grid-cols-[1fr_120px_36px] items-start gap-2"
                    >
                      <div>
                        {r.label && (
                          <div className="mb-0.5 px-1 text-[11px] font-semibold text-indigo">
                            {r.label}
                          </div>
                        )}
                        <input
                          value={r.address}
                          onChange={(e) =>
                            updateRow(r.id, { address: e.target.value.trim() })
                          }
                          placeholder="0x\u2026 address"
                          className={`w-full rounded-lg border bg-canvas px-2.5 py-2 font-mono text-[12px] text-indigo outline-none focus:border-indigo ${
                            bad ? "border-terracotta" : "border-shadow/40"
                          }`}
                        />
                        {bad && (
                          <span className="px-1 text-[10px] font-semibold text-terracotta">
                            invalid address
                          </span>
                        )}
                      </div>
                      <input
                        inputMode="decimal"
                        value={r.amountG}
                        onChange={(e) => setAmount(r.id, e.target.value)}
                        placeholder="0"
                        className="rounded-lg border border-shadow/40 bg-canvas px-2.5 py-2 text-right text-[13px] font-semibold text-indigo tabular-nums outline-none focus:border-indigo"
                      />
                      <button
                        onClick={() => removeRow(r.id)}
                        className="flex h-[38px] items-center justify-center rounded-lg text-fg-soft transition hover:text-terracotta"
                        aria-label="Remove row"
                      >
                        <Trash2 size={15} strokeWidth={2} />
                      </button>
                    </div>
                  );
                })}
              </div>
              <button
                onClick={addRow}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-shadow/40 px-3 py-1.5 text-[12px] font-bold text-indigo transition hover:bg-canvas-warm"
              >
                <Plus size={14} strokeWidth={2.5} /> Add recipient
              </button>
            </div>
          )}

          <div className="flex items-center justify-between rounded-xl bg-canvas-warm px-4 py-3">
            <div className="text-[12px] text-fg-soft">
              Paying{" "}
              <span className="font-bold text-indigo">{payable.length}</span>{" "}
              recipients
            </div>
            <div className="text-right">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fg-soft">
                Total
              </div>
              <div className="display text-[18px] font-bold text-indigo tabular-nums">
                {totalG.toLocaleString()} G$
              </div>
            </div>
          </div>

          {reserveG !== null && (
            <div
              className={`text-[12px] ${reserveShort ? "font-semibold text-terracotta" : "text-fg-soft"}`}
            >
              Reserve: {reserveG.toLocaleString()} G$
              {reserveShort &&
                ` \u00b7 short by ${(totalG - reserveG).toLocaleString()} G$. Fund the reserve first.`}
            </div>
          )}
          {invalidRows.length > 0 && (
            <div className="text-[12px] font-semibold text-terracotta">
              {invalidRows.length} row(s) have an invalid address and will be
              skipped.
            </div>
          )}

          <button
            disabled={payable.length === 0 || reserveShort || cannotSign}
            onClick={() => setStage("review")}
            className="w-full rounded-xl bg-indigo py-3.5 text-[13px] font-bold text-cream transition hover:bg-indigo/90 disabled:opacity-50"
          >
            Review payout
          </button>
        </>
      )}

      {stage === "review" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-terracotta/30 bg-terracotta/10 p-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle
                size={18}
                className="mt-0.5 shrink-0 text-terracotta"
                strokeWidth={2.5}
              />
              <div className="text-[12.5px] leading-relaxed text-indigo">
                <span className="font-bold">
                  This sends real G$ and cannot be undone.
                </span>{" "}
                There is no on-chain double-pay guard, so run this batch only
                once for reference{" "}
                <span className="font-mono">{reference}</span>.
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-paper p-4 shadow-sm">
            <div className="flex justify-between text-[13px]">
              <span className="text-fg-soft">Recipients</span>
              <span className="font-bold text-indigo">{payable.length}</span>
            </div>
            <div className="mt-2 flex justify-between text-[13px]">
              <span className="text-fg-soft">Total G$</span>
              <span className="font-bold text-indigo tabular-nums">
                {totalG.toLocaleString()}
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-canvas-warm p-3">
            <label className="text-[10px] font-bold uppercase tracking-wider text-fg-soft">
              Batch reference
            </label>
            <input
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              className="mt-1 w-full rounded-lg border border-shadow/40 bg-canvas px-2.5 py-1.5 font-mono text-[12px] text-indigo outline-none focus:border-indigo"
            />
          </div>

          {writeError && (
            <div className="text-[12px] font-semibold text-terracotta">
              {writeError.message.includes("User rejected")
                ? "Transaction rejected in wallet."
                : `Failed: ${writeError.message.slice(0, 120)}`}
            </div>
          )}

          <div className="flex gap-2">
            <button
              onClick={() => setStage("edit")}
              disabled={isPending || confirming}
              className="flex-1 rounded-xl border border-shadow/50 py-3 text-[13px] font-bold text-indigo disabled:opacity-50"
            >
              Back
            </button>
            <button
              onClick={handlePay}
              disabled={isPending || confirming || cannotSign}
              className="flex flex-[2] items-center justify-center gap-2 rounded-xl bg-indigo py-3 text-[13px] font-bold text-cream transition hover:bg-indigo/90 disabled:opacity-50"
            >
              {isPending || confirming ? (
                <>
                  <Loader2
                    size={15}
                    className="animate-spin"
                    strokeWidth={2.8}
                  />
                  {isPending ? "Confirm in wallet\u2026" : "Paying\u2026"}
                </>
              ) : (
                <>
                  <Send size={15} strokeWidth={2.5} />
                  Pay {payable.length} recipients
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
