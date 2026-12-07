import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";

export function AdminPageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <span className="text-[11px] font-bold uppercase tracking-wider text-terracotta">
          {eyebrow}
        </span>
        <h1 className="display mt-1 text-[26px] font-bold text-indigo md:text-[28px]">
          {title}
        </h1>
        {description && (
          <p className="mt-1 max-w-2xl text-[13px] text-fg-soft">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-start gap-2">
          {actions}
        </div>
      )}
    </header>
  );
}

export function RefreshButton({
  onClick,
  busy,
}: {
  onClick: () => void;
  busy: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="inline-flex items-center gap-2 rounded-full border border-fg-soft/25 bg-paper px-3.5 py-2 text-[12px] font-semibold text-indigo transition hover:bg-canvas-warm active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:opacity-50"
    >
      <RefreshCw
        size={13}
        strokeWidth={2.5}
        className={busy ? "animate-spin" : ""}
      />
      {busy ? "Refreshing…" : "Refresh"}
    </button>
  );
}

export function AdminStat({
  label,
  value,
  hint,
  accent = false,
}: {
  label: string;
  value: string;
  hint?: string;
  accent?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl p-5 shadow-sm ${accent ? "bg-forest-tint" : "bg-paper"}`}
    >
      <div className="text-[10px] font-bold uppercase tracking-wider text-fg-soft">
        {label}
      </div>
      <div className="display mt-1 text-[24px] font-bold tabular-nums text-indigo">
        {value}
      </div>
      {hint && <div className="mt-0.5 text-[11px] text-fg-soft">{hint}</div>}
    </div>
  );
}
