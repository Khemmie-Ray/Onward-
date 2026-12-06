"use client";

import { useMemo, useState, type ReactNode } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
} from "lucide-react";
import { useAdminQuery } from "@/hooks/admin/useAdminQuery";
import { SeasonTabs, useAdminSeason } from "@/components/admin/AdminSeason";
import {
  AdminPageHeader,
  AdminStat,
  RefreshButton,
} from "@/components/admin/AdminPageHeader";
import type {
  AdminPartnerRow,
  AdminPartnersResponse,
} from "@/app/api/admin/partners/route";

const PAGE_SIZE = 10;

const shortWallet = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

const fmtDate = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "-";

const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "-";

export default function AdminPartnersPage() {
  const { season } = useAdminSeason();
  const { data, isLoading, error, refresh, isRefreshing } =
    useAdminQuery<AdminPartnersResponse>(
      ["admin-partners", season],
      `/api/admin/partners?season=${season}`,
      { staleTimeMs: 60_000 },
    );
  const [copied, setCopied] = useState<string | null>(null);
  const [page, setPage] = useState(0);

  const partners = data?.partners;
  const votesEnabled = data?.votesEnabled ?? false;
  const rows = useMemo(
    () =>
      [...(partners ?? [])].sort(
        (a, b) =>
          Number(b.active) - Number(a.active) ||
          b.counted - a.counted ||
          b.referred - a.referred,
      ),
    [partners],
  );

  const totals = useMemo(() => {
    const t = {
      active: 0,
      referred: 0,
      counted: 0,
      already: 0,
      before: 0,
      week: 0,
      voting: 0,
      notVoting: 0,
    };
    for (const p of rows) {
      if (p.active) t.active += 1;
      t.referred += p.referred;
      t.counted += p.counted;
      t.already += p.alreadyVerified;
      t.before += p.joinedBefore;
      t.week += p.verifiedThisWeek;
      t.voting += p.voting;
      t.notVoting += p.notVoting;
    }
    return t;
  }, [rows]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const visible = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const copyLink = async (p: AdminPartnerRow) => {
    try {
      await navigator.clipboard.writeText(p.link);
      setCopied(p.id);
      setTimeout(() => setCopied((id) => (id === p.id ? null : id)), 1800);
    } catch {
      window.prompt("Copy this link", p.link);
    }
  };

  return (
    <div>
      <AdminPageHeader
        eyebrow="Admin · Partners"
        title="Onboarding partners"
        description="Every partner's referrals in one place, for people who joined in the selected season. Open a partner's link to see their full list."
        actions={
          <>
            <SeasonTabs />
            <RefreshButton onClick={refresh} busy={isRefreshing} />
          </>
        }
      />

      {isLoading ? (
        <div className="flex flex-col gap-3">
          <div className="h-24 animate-pulse rounded-2xl bg-paper" />
          <div className="h-64 animate-pulse rounded-2xl bg-paper" />
        </div>
      ) : error || !data ? (
        <div className="rounded-2xl bg-paper p-8 text-center shadow-sm">
          <p className="text-[13px] text-fg-soft">
            Couldn&apos;t load partner stats.
          </p>
          <button
            type="button"
            onClick={refresh}
            className="mt-4 rounded-full bg-indigo px-5 py-2 text-[12.5px] font-bold text-paper transition hover:bg-indigo/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo"
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          <div
            className={`mb-6 grid grid-cols-2 gap-3 ${votesEnabled ? "md:grid-cols-3 xl:grid-cols-6" : "md:grid-cols-5"}`}
          >
            <AdminStat
              label="Active partners"
              value={totals.active.toLocaleString("en-US")}
            />
            <AdminStat
              label="People referred"
              value={totals.referred.toLocaleString("en-US")}
            />
            <AdminStat
              label="Counted"
              value={totals.counted.toLocaleString("en-US")}
              hint={`${pct(totals.counted, totals.referred)} of referred · ${totals.week} this week`}
              accent
            />
            <AdminStat
              label="Already verified"
              value={totals.already.toLocaleString("en-US")}
              hint="Verified before joining"
            />
            <AdminStat
              label="Joined before"
              value={totals.before.toLocaleString("en-US")}
              hint="Account older than the partnership"
            />
            {votesEnabled && (
              <AdminStat
                label="Voting for Onward"
                value={totals.voting.toLocaleString("en-US")}
                hint={`${totals.notVoting} verified referrals haven't voted`}
              />
            )}
          </div>

          {rows.length === 0 ? (
            <p className="rounded-2xl bg-paper p-8 text-center text-[13px] text-fg-soft shadow-sm">
              No partners yet. Add one with add_partner in the SQL editor.
            </p>
          ) : (
            <>
              {/* Phones: one card per partner */}
              <ul className="flex flex-col gap-3 md:hidden">
                {visible.map((p) => (
                  <li
                    key={p.id}
                    className={`rounded-2xl bg-paper p-4 shadow-sm ${p.active ? "" : "opacity-60"}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <PartnerCell p={p} />
                      <LinkActions
                        p={p}
                        copied={copied === p.id}
                        onCopy={() => copyLink(p)}
                      />
                    </div>
                    <dl className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
                      <Field label="Referred">{p.referred}</Field>
                      <Field label="Counted">{p.counted}</Field>
                      <Field label="Rate">{pct(p.counted, p.referred)}</Field>
                      <Field label="Already verified">
                        {p.alreadyVerified}
                      </Field>
                      <Field label="Joined before">{p.joinedBefore}</Field>
                      <Field label="This week">{p.verifiedThisWeek}</Field>
                      {votesEnabled && <Field label="Voting">{p.voting}</Field>}
                      {votesEnabled && (
                        <Field label="Hasn't voted">{p.notVoting}</Field>
                      )}
                    </dl>
                    <p className="mt-2 text-[11px] text-fg-dim">
                      Last referral {fmtDate(p.lastJoinedAt)}
                    </p>
                  </li>
                ))}
              </ul>

              {/* Larger screens: table */}
              <div className="hidden overflow-x-auto rounded-2xl bg-paper p-5 shadow-sm md:block">
                <table className="w-full text-left text-[12.5px]">
                  <thead>
                    <tr className="whitespace-nowrap border-b border-indigo/10 text-[11px] uppercase tracking-wider text-fg-dim">
                      <th className="py-2 pr-4 font-semibold">Partner</th>
                      <th className="py-2 pr-4 text-right font-semibold">
                        Referred
                      </th>
                      <th className="py-2 pr-4 text-right font-semibold">
                        Counted
                      </th>
                      <th className="py-2 pr-4 text-right font-semibold">
                        Rate
                      </th>
                      <th
                        className="py-2 pr-4 text-right font-semibold"
                        title="Verified before joining Onward"
                      >
                        Already verified
                      </th>
                      <th
                        className="py-2 pr-4 text-right font-semibold"
                        title="Account created before the partnership"
                      >
                        Joined before
                      </th>
                      <th className="py-2 pr-4 text-right font-semibold">
                        This week
                      </th>
                      {votesEnabled && (
                        <th
                          className="py-2 pr-4 text-right font-semibold"
                          title="Verified referrals voting for Onward on Flow State / not yet voting"
                        >
                          Voting
                        </th>
                      )}
                      <th className="py-2 pr-4 font-semibold">Last referral</th>
                      <th className="py-2 pr-4 font-semibold">Partner since</th>
                      <th className="py-2 font-semibold">
                        <span className="sr-only">Link</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((p) => (
                      <tr
                        key={p.id}
                        className={`border-b border-indigo/5 last:border-0 ${p.active ? "" : "opacity-60"}`}
                      >
                        <td className="py-3 pr-4">
                          <PartnerCell p={p} />
                        </td>
                        <td className="py-3 pr-4 text-right tabular-nums">
                          {p.referred}
                        </td>
                        <td className="py-3 pr-4 text-right font-semibold tabular-nums text-forest">
                          {p.counted}
                        </td>
                        <td className="py-3 pr-4 text-right tabular-nums">
                          {pct(p.counted, p.referred)}
                        </td>
                        <td
                          className={`py-3 pr-4 text-right tabular-nums ${p.alreadyVerified > 0 ? "font-semibold text-terracotta" : "text-fg-dim"}`}
                        >
                          {p.alreadyVerified}
                        </td>
                        <td
                          className={`py-3 pr-4 text-right tabular-nums ${p.joinedBefore > 0 ? "font-semibold text-terracotta" : "text-fg-dim"}`}
                        >
                          {p.joinedBefore}
                        </td>
                        <td className="py-3 pr-4 text-right tabular-nums">
                          {p.verifiedThisWeek}
                        </td>
                        {votesEnabled && (
                          <td className="whitespace-nowrap py-3 pr-4 text-right tabular-nums">
                            <span className="font-semibold text-forest">
                              {p.voting}
                            </span>
                            <span className="text-fg-dim">
                              {" "}
                              / {p.voting + p.notVoting}
                            </span>
                          </td>
                        )}
                        <td className="whitespace-nowrap py-3 pr-4">
                          {fmtDate(p.lastJoinedAt)}
                        </td>
                        <td className="whitespace-nowrap py-3 pr-4">
                          {fmtDate(p.addedAt)}
                        </td>
                        <td className="py-3">
                          <LinkActions
                            p={p}
                            copied={copied === p.id}
                            onCopy={() => copyLink(p)}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {pages > 1 && (
                <div className="mt-4 flex items-center justify-between gap-3 px-1">
                  <p className="text-[12px] text-fg-soft">
                    {current * PAGE_SIZE + 1}–
                    {Math.min(rows.length, (current + 1) * PAGE_SIZE)} of{" "}
                    {rows.length}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPage(current - 1)}
                      disabled={current === 0}
                      aria-label="Previous page"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-fg-soft/25 text-indigo transition hover:bg-canvas-warm active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:opacity-40"
                    >
                      <ChevronLeft size={15} />
                    </button>
                    <span className="min-w-12 text-center text-[12px] font-semibold tabular-nums text-indigo">
                      {current + 1} / {pages}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPage(current + 1)}
                      disabled={current >= pages - 1}
                      aria-label="Next page"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-fg-soft/25 text-indigo transition hover:bg-canvas-warm active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo disabled:opacity-40"
                    >
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          <p className="mt-4 px-1 text-[11.5px] leading-relaxed text-fg-dim">
            <b>Counted</b> = joined during the partnership and verified with
            GoodID after joining Onward: the number to pay on.{" "}
            <b>Already verified</b> = their wallet was verified before they
            joined. <b>Joined before</b> = their account is older than the
            partnership. Both are shown in red when above zero and are left out
            of Counted. Statuses use each person&apos;s saved GoodID status; a
            partner&apos;s own page re-checks GoodID when it opens.
            {votesEnabled &&
              " Voting shows verified referrals voting for Onward on Flow State right now, out of all verified referrals who could."}
          </p>
        </>
      )}
    </div>
  );
}

function PartnerCell({ p }: { p: AdminPartnerRow }) {
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="truncate text-[13px] font-bold text-indigo">
          {p.name}
        </span>
        {!p.active && (
          <span className="rounded-full bg-canvas-warm px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-fg-soft">
            Off
          </span>
        )}
      </div>
      {p.label && <p className="text-[11.5px] text-fg-soft">{p.label}</p>}
      <p className="font-mono text-[11px] text-fg-dim" title={p.wallet}>
        {shortWallet(p.wallet)}
      </p>
    </div>
  );
}

function LinkActions({
  p,
  copied,
  onCopy,
}: {
  p: AdminPartnerRow;
  copied: boolean;
  onCopy: () => void;
}) {
  const btn =
    "inline-flex h-8 w-8 items-center justify-center rounded-full border border-fg-soft/25 text-indigo transition hover:bg-canvas-warm active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo";
  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        onClick={onCopy}
        aria-label={`Copy ${p.name}'s link`}
        title={copied ? "Copied" : "Copy link"}
        className={btn}
      >
        {copied ? (
          <Check size={14} className="text-forest" />
        ) : (
          <Copy size={14} />
        )}
      </button>
      <a
        href={p.link}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Open ${p.name}'s dashboard`}
        title="Open dashboard"
        className={btn}
      >
        <ExternalLink size={14} />
      </a>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-fg-dim">{label}</dt>
      <dd className="mt-0.5 font-semibold tabular-nums text-indigo">
        {children}
      </dd>
    </div>
  );
}
