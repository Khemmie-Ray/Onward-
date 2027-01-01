"use client";

import { useMemo, useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import type {
  FlowVoteHistory,
  FlowVoteStatus,
  PartnerMissedReferral,
  PartnerReferral,
  PartnerReferralStatus,
  PartnerStats,
  PartnerWelcome,
} from "@/lib/data/partners";
import { SEASON_LABEL, SEASON_START } from "@/lib/season";

const PAGE_SIZE = 10;

type Filter =
  | "all"
  | "qualified"
  | "needs_activity"
  | "needs_claim"
  | "verified"
  | "not_verified"
  | "not_voting";
type Scope = "season" | "all";

const SEASON_START_MS = Date.parse(`${SEASON_START}T00:00:00Z`);
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "qualified", label: "Qualified" },
  { key: "needs_activity", label: "Needs a lesson or game" },
  { key: "needs_claim", label: "Needs to claim" },
  { key: "verified", label: "Verified" },
  { key: "not_verified", label: "Not verified" },
];

const VOTE_FILTER: { key: Filter; label: string } = {
  key: "not_voting",
  label: "Hasn't voted",
};

const VOTE: Record<
  FlowVoteStatus,
  { label: string; className: string } | null
> = {
  voting: {
    label: "Voting for Onward",
    className: "bg-forest-tint text-forest",
  },
  not_voted: {
    label: "Hasn't voted",
    className: "bg-mustard-tint text-indigo",
  },
  not_joined: {
    label: "Not in council yet",
    className: "bg-canvas-warm text-fg-soft",
  },
  unknown: null,
};

type Epochs = PartnerStats["epochs"];

function historyText(h: FlowVoteHistory | null, epochs: Epochs): string | null {
  if (!h) return null;
  if (epochs.configured) {
    const of = Math.max(1, Math.min(epochs.soFar, epochs.total));
    return of < epochs.total
      ? `Voted in ${h.epochs.length} of ${of} epochs so far`
      : `Voted in ${h.epochs.length} of ${epochs.total} epochs`;
  }
  if (h.times === 0) return "No votes this season";
  return `Voted ${h.times} time${h.times === 1 ? "" : "s"} this season`;
}

const needsActivity = (r: PartnerReferral) =>
  r.status !== "not_verified" && r.active === false;

/** Verified and active, but hasn't claimed anything from their wallet yet. */
const needsClaim = (r: PartnerReferral) =>
  r.status !== "not_verified" && r.active === true && r.qualified === false;

const needsVote = (r: PartnerReferral) =>
  r.status !== "not_verified" &&
  (r.vote === "not_voted" || r.vote === "not_joined");

const STATUS: Record<
  PartnerReferralStatus,
  { label: string; className: string }
> = {
  verified_onward: {
    label: "Verified on Onward",
    className: "bg-forest-tint text-forest",
  },
  verified: {
    label: "Already verified",
    className: "bg-mustard-tint text-indigo",
  },
  not_verified: {
    label: "Not verified",
    className: "bg-canvas-warm text-fg-soft",
  },
};

/** Name, or any part of the wallet. A full pasted address is matched against
 *  the start and end of the shortened one, so full wallets never reach the page. */
function matchesSearch(r: PartnerReferral, raw: string): boolean {
  const q = raw.trim().toLowerCase();
  if (!q) return true;
  if (r.name.toLowerCase().includes(q)) return true;
  const short = r.wallet.toLowerCase();
  const [start, end = ""] = short.split("…");
  if (/^0x[0-9a-f]{40}$/.test(q)) return q.startsWith(start) && q.endsWith(end);
  return short.includes(q) || start.includes(q) || end.includes(q);
}

/** The UTC day someone joined, as YYYY-MM-DD. */
const dayOf = (iso: string) => iso.slice(0, 10);

const fmtDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

type DayStats = {
  joined: number;
  verified: number;
  qualified: number;
  welcome: number;
};

const dayLine = (s: DayStats) =>
  `${s.joined} joined · ${s.verified} verified · ${s.qualified} qualified` +
  (s.welcome > 0 ? ` · ${s.welcome} claimed welcome` : "");

const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });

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
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const { partner, referrals, missed, checkedAt, votesEnabled, epochs } = stats;
  const filters = votesEnabled ? [...FILTERS, VOTE_FILTER] : FILTERS;

  const scoped = useMemo(
    () =>
      scope === "season"
        ? referrals.filter((r) => Date.parse(r.joinedAt) >= SEASON_START_MS)
        : referrals,
    [referrals, scope],
  );

  const totals = useMemo(() => {
    const weekAgo = Date.parse(checkedAt) - WEEK_MS;
    const onOnward = scoped.filter((r) => r.status === "verified_onward");
    return {
      referred: scoped.length,
      qualified: scoped.filter((r) => r.qualified === true).length,
      activityKnown: scoped.every(
        (r) => r.active !== null && r.qualified !== null,
      ),
      onOnward: onOnward.length,
      already: scoped.filter((r) => r.status === "verified").length,
      notVerified: scoped.filter((r) => r.status === "not_verified").length,
      voting: scoped.filter((r) => r.vote === "voting").length,
      canVote: scoped.filter((r) => r.status !== "not_verified").length,
      verifiedThisWeek: onOnward.filter(
        (r) => r.verifiedAt && Date.parse(r.verifiedAt) >= weekAgo,
      ).length,
    };
  }, [scoped, checkedAt]);

  const filtered = useMemo(() => {
    if (filter === "qualified")
      return scoped.filter((r) => r.qualified === true);
    if (filter === "needs_activity") return scoped.filter(needsActivity);
    if (filter === "needs_claim") return scoped.filter(needsClaim);
    if (filter === "verified")
      return scoped.filter((r) => r.status !== "not_verified");
    if (filter === "not_verified")
      return scoped.filter((r) => r.status === "not_verified");
    if (filter === "not_voting") return scoped.filter(needsVote);
    return scoped;
  }, [scoped, filter]);

  const rows = useMemo(
    () => filtered.filter((r) => matchesSearch(r, query)),
    [filtered, query],
  );

  // Per-day counts for the rows that match, so each date heading adds up.
  const byDay = useMemo(() => {
    const map = new Map<string, DayStats>();
    for (const r of rows) {
      const key = dayOf(r.joinedAt);
      const s = map.get(key) ?? {
        joined: 0,
        verified: 0,
        qualified: 0,
        welcome: 0,
      };
      s.joined += 1;
      if (r.status !== "not_verified") s.verified += 1;
      if (r.qualified === true) s.qualified += 1;
      if (r.welcome.state === "claimed") s.welcome += 1;
      map.set(key, s);
    }
    return map;
  }, [rows]);

  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const visible = rows.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
  const rate =
    totals.referred > 0
      ? Math.round((totals.qualified / totals.referred) * 100)
      : 0;
  const sinceMs = Date.parse(partner.since);
  const beforePartnership = (r: PartnerReferral) =>
    Date.parse(r.joinedAt) < sinceMs;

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
        {partner.referralCode && <InviteBox code={partner.referralCode} />}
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

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Tile label="People referred" value={totals.referred} />
        <Tile
          label="Qualified"
          value={totals.activityKnown ? totals.qualified : "-"}
          note={
            totals.activityKnown
              ? `${rate}% of referrals · verified and claimed from their wallet`
              : "Couldn't check activity just now. Refresh in a moment."
          }
          accent
        />
        <Tile
          label="Verified on Onward"
          value={totals.onOnward}
          note={`Verified after joining · ${totals.verifiedThisWeek} this week`}
        />
        <Tile
          label="Already verified"
          value={totals.already}
          note="Verified before joining Onward"
        />
        <Tile label="Not verified yet" value={totals.notVerified} />
        {votesEnabled && (
          <Tile
            label="Voting for Onward"
            value={totals.voting}
            note={`of ${totals.canVote} verified on Flow State`}
          />
        )}
      </section>

      <section className="rounded-3xl border-2 border-indigo/10 bg-white p-5 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-[17px] font-bold text-indigo">
              Referrals
            </h2>
            <p className="mt-1 text-[12px] text-fg-soft">
              Newest first, grouped by the day they joined. Verification is
              re-checked on GoodID when this page loads.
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

        <label className="relative mt-4 flex w-full items-center md:max-w-sm">
          <span className="sr-only">Search by name or wallet</span>
          <Search
            size={15}
            strokeWidth={2.4}
            className="pointer-events-none absolute left-3.5 text-fg-dim"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
            placeholder="Search by name or wallet"
            className="w-full rounded-full border-2 border-indigo/10 bg-white py-2 pl-10 pr-10 text-[13px] text-indigo placeholder:text-fg-dim focus:border-indigo/30 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setQuery("");
                setPage(0);
              }}
              className="absolute right-2 inline-flex h-7 w-7 items-center justify-center rounded-full text-fg-soft transition hover:bg-canvas-warm hover:text-indigo focus-visible:outline-2 focus-visible:outline-indigo"
            >
              <X size={14} strokeWidth={2.6} />
            </button>
          )}
        </label>

        <div className="mt-3 inline-flex max-w-full flex-wrap gap-1 rounded-3xl bg-canvas-warm p-1">
          {filters.map((f) => (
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
              : query.trim()
                ? "No referrals match your search."
                : "No referrals match this filter."}
          </p>
        ) : (
          <>
            <ul className="mt-4 flex flex-col gap-2 md:hidden">
              {visible.flatMap((r, i) => {
                const day = dayOf(r.joinedAt);
                const first = i === 0 || dayOf(visible[i - 1].joinedAt) !== day;
                const heading = first ? (
                  <li key={`day-${day}`} className="mt-2 px-1 first:mt-0">
                    <p className="text-[12.5px] font-bold text-indigo">
                      {fmtDay(day)}
                    </p>
                    <p className="text-[11.5px] text-fg-soft">
                      {dayLine(byDay.get(day)!)}
                    </p>
                  </li>
                ) : null;
                const card = (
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
                        {beforePartnership(r) && <EarlierTag />}
                      </div>
                      <StatusPill status={r.status} />
                    </div>
                    <QualifiedPill r={r} />
                    <WelcomePill welcome={r.welcome} />
                    {votesEnabled && <VotePill vote={r.vote} />}
                    {votesEnabled && historyText(r.voteHistory, epochs) && (
                      <p className="mt-1 text-[11px] text-fg-soft">
                        {historyText(r.voteHistory, epochs)}
                      </p>
                    )}
                    <dl className="mt-3 grid grid-cols-3 gap-2 text-[11px]">
                      <Field label="Joined">{fmtDate(r.joinedAt)}</Field>
                      <Field label="Verified">{fmtDate(r.verifiedAt)}</Field>
                      <Field label="Last active">
                        {fmtDate(r.lastActiveAt)}
                      </Field>
                    </dl>
                  </li>
                );
                return heading ? [heading, card] : [card];
              })}
            </ul>
            <div className="mt-4 hidden overflow-x-auto md:block">
              <table className="w-full text-left text-[12.5px]">
                <thead>
                  <tr className="whitespace-nowrap border-b border-indigo/10 text-[11px] uppercase tracking-wider text-fg-dim">
                    <th className="py-2 pr-4 font-semibold">Name</th>
                    <th className="py-2 pr-4 font-semibold">Wallet</th>
                    <th className="py-2 pr-4 font-semibold">Joined</th>
                    <th className="py-2 pr-4 font-semibold">Status</th>
                    <th className="py-2 pr-4 font-semibold">Welcome reward</th>
                    {votesEnabled && (
                      <th className="py-2 pr-4 font-semibold">
                        Flow State vote
                      </th>
                    )}
                    <th className="py-2 pr-4 font-semibold">Verified on</th>
                    <th className="py-2 font-semibold">Last active</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.flatMap((r, i) => {
                    const day = dayOf(r.joinedAt);
                    const first =
                      i === 0 || dayOf(visible[i - 1].joinedAt) !== day;
                    const row = (
                      <Row
                        key={`${r.wallet}-${r.joinedAt}`}
                        r={r}
                        earlier={beforePartnership(r)}
                        showVote={votesEnabled}
                        epochs={epochs}
                      />
                    );
                    if (!first) return [row];
                    return [
                      <tr key={`day-${day}`} className="bg-canvas-warm/60">
                        <td
                          colSpan={votesEnabled ? 8 : 7}
                          className="rounded-lg px-3 py-2 text-[12px]"
                        >
                          <span className="font-bold text-indigo">
                            {fmtDay(day)}
                          </span>
                          <span className="ml-2 text-fg-soft">
                            {dayLine(byDay.get(day)!)}
                          </span>
                        </td>
                      </tr>,
                      row,
                    ];
                  })}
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

      {missed.length > 0 && <MissedList missed={missed} />}

      <p className="px-1 text-[11.5px] leading-relaxed text-fg-dim">
        &quot;Qualified&quot; means the person is verified and has claimed
        something from their own wallet, such as a lesson badge, their game
        points or their welcome reward. These are the referrals that count, the
        same rule Onward uses for referral points. Everyone who qualified before
        this rule began keeps their status. Use the &quot;Needs to claim&quot;
        filter to see who has done a lesson or game but not claimed yet.
        &quot;Verified on Onward&quot; means they completed GoodID verification
        after joining Onward. &quot;Already verified&quot; means their wallet
        was verified before they joined, for example through GoodWallet. Use the
        &quot;Needs a lesson or game&quot; filter to see who to nudge.
        &quot;Joined before partnership&quot; marks accounts created before you
        became a partner. &quot;Welcome reward&quot; shows whether people
        offered the G$ welcome reward from 23 December claimed it within their
        24 hours.
        {votesEnabled && (
          <>
            {" "}
            Flow State vote is read live from the GoodBuilders council:
            &quot;Hasn&apos;t voted&quot; can vote now but hasn&apos;t picked
            Onward; &quot;Not in council yet&quot; needs to open Vote for Onward
            in the app first. Use the &quot;Hasn&apos;t voted&quot; filter to
            see who to remind.
          </>
        )}{" "}
        Anyone with this link can see this page, so keep it private.
      </p>
    </div>
  );
}

function InviteBox({ code }: { code: string }) {
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const link = `https://onwardlearn.app/?ref=${code}`;
  const copy = async (what: "code" | "link") => {
    try {
      await navigator.clipboard.writeText(what === "code" ? code : link);
      setCopied(what);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      // clipboard blocked: the code is on screen to copy by hand
    }
  };
  return (
    <div className="mt-5 rounded-2xl bg-paper/10 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-mint">
          Your invite code
        </span>
        {/* Sans with a slashed zero, so the letter O and the number 0 differ. */}
        <span className="font-sans text-[16px] font-bold tracking-[0.12em] slashed-zero">
          {code}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {(["code", "link"] as const).map((what) => (
          <button
            key={what}
            type="button"
            onClick={() => copy(what)}
            className="inline-flex items-center gap-1.5 rounded-full bg-paper px-3 py-1.5 text-[12px] font-bold text-indigo transition hover:bg-paper/90 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-mint"
          >
            {copied === what ? (
              <Check size={13} strokeWidth={2.8} />
            ) : (
              <Copy size={13} strokeWidth={2.5} />
            )}
            {copied === what
              ? "Copied"
              : what === "code"
                ? "Copy code"
                : "Copy link"}
          </button>
        ))}
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-paper/70">
        If someone opens your link inside WhatsApp, Telegram or X, the link can
        get lost when they sign in. Ask them to type your code on the sign-up
        screen, or under &quot;Who invited you?&quot; on their profile within 3
        days of joining.
      </p>
    </div>
  );
}

function MissedList({ missed }: { missed: PartnerMissedReferral[] }) {
  return (
    <section className="rounded-4xl border-2 border-indigo/10 bg-white p-5 md:p-6">
      <h2 className="font-display text-[18px] font-bold text-indigo">
        Used your code but not counted
      </h2>
      <p className="mt-1 text-[12.5px] text-fg-soft">
        These people entered your code, but it couldn&apos;t be linked to them.
        The reason is shown for each.
      </p>
      <ul className="mt-4 flex flex-col divide-y divide-indigo/10">
        {missed.map((m) => (
          <li
            key={`${m.wallet}-${m.triedAt}`}
            className="flex flex-col gap-1 py-3 md:flex-row md:items-center md:justify-between md:gap-4"
          >
            <div className="min-w-0">
              <p className="truncate text-[14px] font-semibold text-indigo">
                {m.name}
              </p>
              <p className="font-mono text-[11.5px] text-fg-soft">
                {m.wallet} · {fmtDate(m.triedAt)}
              </p>
            </div>
            <span className="inline-flex self-start rounded-full bg-canvas-warm px-2.5 py-1 text-[11px] font-bold text-fg-soft md:self-auto">
              {m.reason}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Tile({
  label,
  value,
  note,
  accent = false,
}: {
  label: string;
  value: number | string;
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
        {typeof value === "number" ? value.toLocaleString("en-US") : value}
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

function QualifiedPill({ r }: { r: PartnerReferral }) {
  if (r.qualified === true) {
    return (
      <span className="mt-1.5 flex w-fit whitespace-nowrap rounded-full bg-forest px-2.5 py-1 text-[11px] font-bold text-paper">
        Qualified
      </span>
    );
  }
  if (needsClaim(r)) {
    return (
      <span className="mt-1.5 flex w-fit whitespace-nowrap rounded-full bg-mustard-tint px-2.5 py-1 text-[11px] font-bold text-indigo">
        Hasn&apos;t claimed yet
      </span>
    );
  }
  if (!needsActivity(r)) return null;
  return (
    <span className="mt-1.5 flex w-fit whitespace-nowrap rounded-full bg-mustard-tint px-2.5 py-1 text-[11px] font-bold text-indigo">
      No lesson or game yet
    </span>
  );
}

const WELCOME_PILL: Record<
  Exclude<PartnerWelcome["state"], "none">,
  { label: string; className: string; prefix: string }
> = {
  claimed: {
    label: "Claimed",
    className: "bg-forest-tint text-forest",
    prefix: "",
  },
  open: {
    label: "Open",
    className: "bg-mustard-tint text-indigo",
    prefix: "Closes ",
  },
  missed: {
    label: "Missed",
    className: "bg-canvas-warm text-fg-soft",
    prefix: "Closed ",
  },
};

/** Welcome reward state, with when it was claimed or when it closes. */
function WelcomePill({
  welcome,
  inline = false,
}: {
  welcome: PartnerWelcome;
  inline?: boolean;
}) {
  if (welcome.state === "none")
    return inline ? <span className="text-fg-dim">-</span> : null;
  const w = WELCOME_PILL[welcome.state];
  return (
    <div className={inline ? "" : "mt-2"}>
      <span
        className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ${w.className}`}
      >
        {inline ? w.label : `Welcome reward: ${w.label}`}
      </span>
      <p className="mt-1 whitespace-nowrap text-[11px] text-fg-soft">
        {w.prefix}
        {fmtTime(welcome.at)} UTC
      </p>
    </div>
  );
}

function EarlierTag() {
  return (
    <p className="mt-1 inline-flex rounded-full bg-canvas-warm px-2 py-0.5 text-[10.5px] font-bold text-fg-soft">
      Joined before partnership
    </p>
  );
}

function VotePill({
  vote,
  inline = false,
}: {
  vote: FlowVoteStatus;
  inline?: boolean;
}) {
  const v = VOTE[vote];
  if (!v) return inline ? <span className="text-fg-dim">-</span> : null;
  return (
    <span
      className={`${inline ? "" : "mt-2 "}inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold ${v.className}`}
    >
      {v.label}
    </span>
  );
}

function Row({
  r,
  earlier,
  showVote,
  epochs,
}: {
  r: PartnerReferral;
  earlier: boolean;
  showVote: boolean;
  epochs: Epochs;
}) {
  const history = historyText(r.voteHistory, epochs);
  return (
    <tr className="border-b border-indigo/5 last:border-0">
      <td className="py-2.5 pr-4 font-semibold text-indigo">
        {r.name}
        {earlier && (
          <>
            <br />
            <EarlierTag />
          </>
        )}
      </td>
      <td className="py-2.5 pr-4 font-mono text-[11.5px] text-fg-dim">
        {r.wallet}
      </td>
      <td className="whitespace-nowrap py-2.5 pr-4">{fmtDate(r.joinedAt)}</td>
      <td className="py-2.5 pr-4">
        <StatusPill status={r.status} />
        <QualifiedPill r={r} />
      </td>
      <td className="py-2.5 pr-4">
        <WelcomePill welcome={r.welcome} inline />
      </td>
      {showVote && (
        <td className="py-2.5 pr-4">
          <VotePill vote={r.vote} inline />
          {history && (
            <p className="mt-1 whitespace-nowrap text-[11px] text-fg-soft">
              {history}
            </p>
          )}
        </td>
      )}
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
