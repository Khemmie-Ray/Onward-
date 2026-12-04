"use client";

import { useAdminQuery } from "@/hooks/admin/useAdminQuery";
import { SeasonTabs, useAdminSeason } from "@/components/admin/AdminSeason";
import {
  AdminPageHeader,
  AdminStat,
  RefreshButton,
} from "@/components/admin/AdminPageHeader";
import { getSeason } from "@/lib/season";
import type {
  ReferrerRow,
  ReferrerTotals,
} from "@/app/api/admin/referrers/route";

type ReferrerResponse = { referrers: ReferrerRow[]; totals: ReferrerTotals };

const convClass = (conv: number) =>
  conv >= 50 ? "text-forest" : conv >= 20 ? "text-mustard" : "text-terracotta";

export default function AdminReferralPage() {
  const { season } = useAdminSeason();
  const { data, isLoading, error, refresh, isRefreshing } =
    useAdminQuery<ReferrerResponse>(
      ["admin-referrers", season],
      `/api/admin/referrers?season=${season}`,
    );

  const rows = data?.referrers ?? [];
  const totals = data?.totals ?? null;
  const scopeText = season === "all" ? "all time" : getSeason(season).short;

  return (
    <div>
      <AdminPageHeader
        eyebrow="Admin · Referrals"
        title="Referrers"
        description={`People invited during ${scopeText}, ranked by quality referrals: invitees who verified and did real activity.`}
        actions={
          <>
            <SeasonTabs />
            <RefreshButton onClick={refresh} busy={isRefreshing} />
          </>
        }
      />

      {totals && (
        <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
          <AdminStat
            label="Total referred"
            value={totals.total_referred.toLocaleString("en-US")}
          />
          <AdminStat
            label="Quality referrals"
            value={totals.total_quality.toLocaleString("en-US")}
            accent
          />
          <AdminStat
            label="Onward verified"
            value={totals.total_onward_verified.toLocaleString("en-US")}
          />
          <AdminStat label="Conversion" value={`${totals.conversion_rate}%`} />
          <AdminStat
            label="Active referrers"
            value={totals.active_referrers.toLocaleString("en-US")}
          />
        </div>
      )}

      {isLoading ? (
        <div className="rounded-2xl bg-paper p-8 text-center text-[13px] text-fg-soft shadow-sm">
          Loading referrers…
        </div>
      ) : error ? (
        <div className="rounded-2xl bg-paper p-8 text-center text-[13px] text-fg-soft shadow-sm">
          Couldn&apos;t load referrers. Try refreshing.
        </div>
      ) : rows.length === 0 ? (
        <div className="rounded-2xl bg-paper p-8 text-center text-[13px] text-fg-soft shadow-sm">
          No referrals in this range.
        </div>
      ) : (
        <>
          {/* Phones: one card per referrer */}
          <ul className="flex flex-col gap-3 md:hidden">
            {rows.map((r, i) => {
              const conv =
                r.total_invited > 0
                  ? Math.round((r.quality_referrals / r.total_invited) * 100)
                  : 0;
              return (
                <li
                  key={r.referrer_id}
                  className="rounded-2xl bg-paper p-4 shadow-sm"
                >
                  <div className="flex items-start gap-3">
                    <span className="text-[13px] font-bold tabular-nums text-fg-soft">
                      {i + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-indigo">
                        {r.referrer_name}
                      </p>
                      <p className="truncate font-mono text-[10.5px] text-fg-soft">
                        {r.referrer_wallet}
                      </p>
                    </div>
                  </div>
                  <dl className="mt-3 grid grid-cols-4 gap-2 text-[11px]">
                    <div>
                      <dt className="text-fg-dim">Onward ✓</dt>
                      <dd className="font-bold tabular-nums text-forest">
                        {r.onward_verified}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-fg-dim">Quality</dt>
                      <dd className="font-bold tabular-nums text-indigo">
                        {r.quality_referrals}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-fg-dim">Invited</dt>
                      <dd className="tabular-nums text-fg-soft">
                        {r.total_invited}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-fg-dim">Conv.</dt>
                      <dd
                        className={`font-semibold tabular-nums ${convClass(conv)}`}
                      >
                        {conv}%
                      </dd>
                    </div>
                  </dl>
                </li>
              );
            })}
          </ul>

          {/* Larger screens: table */}
          <div className="hidden overflow-hidden rounded-2xl bg-paper shadow-sm md:block">
            <div className="grid grid-cols-[36px_1fr_90px_80px_80px_70px] gap-2 border-b border-shadow/40 px-4 py-2.5 text-[10px] font-bold uppercase tracking-wider text-fg-soft">
              <span>#</span>
              <span>Referrer</span>
              <span className="text-right">Onward ✓</span>
              <span className="text-right">Quality</span>
              <span className="text-right">Invited</span>
              <span className="text-right">Conv.</span>
            </div>
            {rows.map((r, i) => {
              const conv =
                r.total_invited > 0
                  ? Math.round((r.quality_referrals / r.total_invited) * 100)
                  : 0;
              return (
                <div
                  key={r.referrer_id}
                  className="grid grid-cols-[36px_1fr_90px_80px_80px_70px] items-center gap-2 border-b border-shadow/20 px-4 py-3 last:border-0"
                >
                  <span className="text-[13px] font-bold tabular-nums text-fg-soft">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-indigo">
                      {r.referrer_name}
                    </div>
                    <div className="truncate font-mono text-[10.5px] text-fg-soft">
                      {r.referrer_wallet}
                    </div>
                  </div>
                  <span className="text-right text-[14px] font-bold tabular-nums text-forest">
                    {r.onward_verified}
                  </span>
                  <span className="text-right text-[14px] font-bold tabular-nums text-indigo">
                    {r.quality_referrals}
                  </span>
                  <span className="text-right text-[13px] tabular-nums text-fg-soft">
                    {r.total_invited}
                  </span>
                  <span
                    className={`text-right text-[12px] font-semibold tabular-nums ${convClass(conv)}`}
                  >
                    {conv}%
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}

      <p className="mt-4 text-[11.5px] leading-relaxed text-fg-soft">
        Each season counts the people who <b>joined</b> during it, so a Season 4
        invite stays in Season 4.{" "}
        <span className="font-semibold text-forest">Onward ✓</span> = invitees
        newly verified through Onward (set by the sync-verification job).
        Quality referral = verified and finished a lesson or a round.
      </p>
      <p className="mt-2 text-[11.5px] leading-relaxed text-fg-soft">
        Conversion is quality over total invited: a low rate with a high invited
        count can signal low-quality or gamed referrals.
      </p>
    </div>
  );
}
