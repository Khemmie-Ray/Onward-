"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import type {
  PartnerReferral,
  PartnerReferralStatus,
  PartnerStats,
} from "@/lib/data/partners";
import { SEASON_LABEL, SEASON_START } from "@/lib/season";

const PAGE_SIZE = 20;

type Filter = "all" | "verified" | "not_verified";
type Scope = "season" | "all";

const SEASON_START_MS = Date.parse(`${SEASON_START}T00:00:00Z`);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "verified", label: "Verified" },
  { key: "not_verified", label: "Not verified" },
];

const STATUS: Record<
  PartnerReferralStatus,
  { label: string; className: string }
> = {
  verified_onward: {
    label: "Verified on Onward",
    className: "bg-forest-tint text-forest",
  },
  verified: { label: "Verified", className: "bg-mustard-tint text-indigo" },
  not_verified: {
    label: "Not verified",
    className: "bg-canvas-warm text-fg-soft",
  },
};

const fmtDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "-";

export function PartnerReferrals({ stats }: { stats: PartnerStats }) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [scope, setScope] = useState<Scope>("season");
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);

  const { partner, referrals, checkedAt } = stats;

  const scoped = useMemo(
    () =>
      scope === "season"
        ? referrals.filter((r) => Date.parse(r.joinedAt) >= SEASON_START_MS)
        : referrals,
    [referrals, scope],
  );

  const totals = useMemo(() => {
    const weekAgo = Date.parse(checkedAt) - WEEK_MS;
    const verified = scoped.filter((r) => r.status !== "not_verified");
    return {
      referred: scoped.length,
      verified: verified.length,
      notVerified: scoped.length - verified.length,
      verifiedThisWeek: verified.filter(
        (r) => r.verifiedAt && Date.parse(r.verifiedAt) >= weekAgo,
      ).length,
    };
  }, [scoped, checkedAt]);

  const rows = useMemo(() => {
    if (filter === "verified")
      return scoped.filter((r) => r.status !== "not_verified");
    if (filter === "not_verified")
      return scoped.filter((r) => r.status === "not_verified");
    return scoped;
  }, [scoped, filter]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const visible = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const rate =
    totals.referred > 0
      ? Math.round((totals.verified / totals.referred) * 100)
      : 0;

  return (
    <div className="flex w-full flex-col gap-4">
      <section className="rounded-4xl bg-indigo px-6 py-7 text-paper md:px-8">
        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-mint">
          Partner dashboard{partner.label ? ` · ${partner.label}` : ""}
        </p>
        <h1 className="mt-2 font-display text-[26px] font-bold leading-tight md:text-[32px]">
          {partner.name}&apos;s onboarding
        </h1>
        {partner.wallet && (
          <p className="mt-2 break-all font-mono text-[12px] text-paper/80">
            {partner.wallet}
          </p>
        )}
        <p className="mt-2 text-[12.5px] text-paper/65">
          Partner since {fmtDate(partner.since)} · Updated{" "}
          {new Date(checkedAt).toLocaleTimeString("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: "UTC",
          })}{" "}
          UTC
        </p>
      </section>

      <div
        role="tablist"
        aria-label="Time range"
        className="inline-flex self-start gap-1 rounded-full border-2 border-indigo/10 bg-white p-1"
      >
        {(
          [
            { key: "season", label: SEASON_LABEL.replace("GoodBuilders ", "") },
            { key: "all", label: "All time" },
          ] as const
        ).map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={scope === t.key}
            onClick={() => {
              setScope(t.key);
              setPage(0);
            }}
            className={`rounded-full px-4 py-1.5 text-[12.5px] font-bold transition active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo ${
              scope === t.key
                ? "bg-indigo text-paper"
                : "text-fg-soft hover:text-indigo"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {scope === "season" && (
        <p className="-mt-2 px-1 text-[12px] text-fg-soft">
          People who joined from {fmtDate(`${SEASON_START}T00:00:00Z`)}.
        </p>
      )}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="People referred" value={totals.referred} />
        <Tile
          label="Verified"
          value={totals.verified}
          note={`${rate}% of referrals`}
          accent
        />
        <Tile label="Verified this week" value={totals.verifiedThisWeek} />
        <Tile label="Not verified yet" value={totals.notVerified} />
      </section>

      <section className="rounded-3xl border-2 border-indigo/10 bg-white p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-[17px] font-bold text-indigo">
              Referrals
            </h2>
            <p className="mt-1 text-[12px] text-fg-soft">
              Newest first. Verification is re-checked on GoodID when this page
              loads.
            </p>
          </div>
          <button
            type="button"
            onClick={() => startRefresh(() => router.refresh())}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-full border-2 border-indigo/15 px-3.5 py-1.5 text-[12px] font-bold text-indigo transition hover:border-indigo/30 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:opacity-50"
          >
            <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>

        <div className="mt-4 inline-flex gap-1 rounded-full bg-canvas-warm p-1">
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              onClick={() => {
                setFilter(f.key);
                setPage(0);
              }}
              className={`rounded-full px-3.5 py-1.5 text-[12px] font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo ${
                filter === f.key
                  ? "bg-indigo text-paper"
                  : "text-fg-soft hover:text-indigo"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {rows.length === 0 ? (
          <p className="py-10 text-center text-[13px] text-fg-soft">
            {totals.referred === 0
              ? scope === "season"
                ? "Nobody has joined with this referral link this season yet."
                : "Nobody has joined with this referral link yet."
              : "No referrals match this filter."}
          </p>
        ) : (
          <>
            {/* Phones: one card per person */}
            <ul className="mt-4 flex flex-col gap-2 md:hidden">
              {visible.map((r) => (
                <li
                  key={`${r.wallet}-${r.joinedAt}`}
                  className="rounded-2xl bg-paper p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-bold text-indigo">
                        {r.name}
                      </p>
                      <p className="font-mono text-[11px] text-fg-dim">
                        {r.wallet}
                      </p>
                    </div>
                    <StatusPill status={r.status} />
                  </div>
                  <dl className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
                    <Field label="Joined">{fmtDate(r.joinedAt)}</Field>
                    <Field label="Verified">{fmtDate(r.verifiedAt)}</Field>
                    <Field label="Last active">{fmtDate(r.lastActiveAt)}</Field>
                  </dl>
                </li>
              ))}
            </ul>
            <div className="mt-4 hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[12.5px]">
                <thead>
                  <tr className="whitespace-nowrap border-b border-indigo/10 text-[11px] uppercase tracking-wider text-fg-dim">
                    <th className="py-2 pr-4 font-semibold">Name</th>
                    <th className="py-2 pr-4 font-semibold">Wallet</th>
                    <th className="py-2 pr-4 font-semibold">Joined</th>
                    <th className="py-2 pr-4 font-semibold">Status</th>
                    <th className="py-2 pr-4 font-semibold">Verified on</th>
                    <th className="py-2 font-semibold">Last active</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map((r) => (
                    <Row key={`${r.wallet}-${r.joinedAt}`} r={r} />
                  ))}
                </tbody>
              </table>
            </div>

            {pages > 1 && (
              <div className="mt-4 flex items-center justify-between gap-3 border-t border-indigo/10 pt-4">
                <p className="text-[12px] text-fg-soft">
                  {current * PAGE_SIZE + 1}–
                  {Math.min(rows.length, (current + 1) * PAGE_SIZE)} of{" "}
                  {rows.length}
                </p>
                <div className="flex items-center gap-2">
                  <PageButton
                    label="Previous page"
                    disabled={current === 0}
                    onClick={() => setPage(current - 1)}
                  >
                    <ChevronLeft size={16} strokeWidth={2.6} />
                  </PageButton>
                  <span className="min-w-14 text-center text-[12px] font-semibold tabular-nums text-indigo">
                    {current + 1} / {pages}
                  </span>
                  <PageButton
                    label="Next page"
                    disabled={current >= pages - 1}
                    onClick={() => setPage(current + 1)}
                  >
                    <ChevronRight size={16} strokeWidth={2.6} />
                  </PageButton>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <p className="px-1 text-[11.5px] leading-relaxed text-fg-dim">
        &quot;Verified on Onward&quot; means the person completed GoodID
        verification inside Onward. &quot;Verified&quot; means they were already
        verified, for example through GoodWallet. Anyone with this link can see
        this page, so keep it private.
      </p>
    </div>
  );
}

function Tile({
  label,
  value,
  note,
  accent = false,
}: {
  label: string;
  value: number;
  note?: string;
  accent?: boolean;
}) {
  return (
    <div
      className={`rounded-3xl border-2 p-5 ${
        accent ? "border-forest/20 bg-forest-tint" : "border-indigo/10 bg-white"
      }`}
    >
      <p className="text-[12px] font-semibold text-fg-soft">{label}</p>
      <p className="mt-1 font-display text-[28px] font-bold leading-none tabular-nums text-indigo">
        {value.toLocaleString("en-US")}
      </p>
      {note && <p className="mt-2 text-[11.5px] text-fg-soft">{note}</p>}
    </div>
  );
}

function StatusPill({ status }: { status: PartnerReferralStatus }) {
  const s = STATUS[status];
  return (
    <span
      className={`inline-flex shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ${s.className}`}
    >
      {s.label}
    </span>
  );
}

function Row({ r }: { r: PartnerReferral }) {
  return (
    <tr className="border-b border-indigo/5 last:border-0">
      <td className="py-2.5 pr-4 font-semibold text-indigo">{r.name}</td>
      <td className="py-2.5 pr-4 font-mono text-[11.5px] text-fg-dim">
        {r.wallet}
      </td>
      <td className="whitespace-nowrap py-2.5 pr-4">{fmtDate(r.joinedAt)}</td>
      <td className="py-2.5 pr-4">
        <StatusPill status={r.status} />
      </td>
      <td className="whitespace-nowrap py-2.5 pr-4">{fmtDate(r.verifiedAt)}</td>
      <td className="whitespace-nowrap py-2.5">{fmtDate(r.lastActiveAt)}</td>
    </tr>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-fg-dim">{label}</dt>
      <dd className="mt-0.5 font-semibold text-indigo">{children}</dd>
    </div>
  );
}

function PageButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-9 w-9 items-center justify-center rounded-full border-2 border-indigo/15 bg-white text-indigo transition hover:border-indigo/30 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:cursor-not-allowed disabled:opacity-35"
    >
      {children}
    </button>
  );
}
