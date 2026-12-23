"use client";

import { formatUnits } from "viem";
import { useReadContract } from "wagmi";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";
import { onwardClaimsAdminAbi } from "@/hooks/admin/useClaimsAdmin";
import { useAdminQuery } from "@/hooks/admin/useAdminQuery";
import { VerificationChecker } from "@/components/admin/VerificationChecker";
import { SeasonTabs, useAdminSeason } from "@/components/admin/AdminSeason";
import {
  AdminPageHeader,
  AdminStat,
  RefreshButton,
} from "@/components/admin/AdminPageHeader";
import { getSeason } from "@/lib/season";
import type { AdminOverviewResponse } from "@/app/api/admin/overview/route";

function useG(
  fn:
    | "reserveBalance"
    | "totalClaimedG"
    | "totalContestPaidG"
    | "totalUbiClaimedG",
) {
  const { data } = useReadContract({
    address: CONTRACT_ADDRESSES.onwardClaims,
    abi: onwardClaimsAdminAbi,
    functionName: fn,
  });
  return data !== undefined ? Number(formatUnits(data as bigint, 18)) : null;
}

const whole = (n: number) => n.toLocaleString("en-US");
const gd = (n: number | null) =>
  n === null
    ? "…"
    : `${n.toLocaleString("en-US", { maximumFractionDigits: 0 })} G$`;

export default function AdminOverviewPage() {
  const { season } = useAdminSeason();
  const { data, isLoading, error, refresh, isRefreshing } =
    useAdminQuery<AdminOverviewResponse>(
      ["admin-overview", season],
      `/api/admin/overview?season=${season}`,
      { staleTimeMs: 60_000 },
    );

  const reserve = useG("reserveBalance");
  const claimed = useG("totalClaimedG");
  const contest = useG("totalContestPaidG");
  const ubi = useG("totalUbiClaimedG");

  const t = data?.totals;
  const seasonName = getSeason(season).short;

  return (
    <div>
      <AdminPageHeader
        eyebrow="Admin · Overview"
        title="Overview"
        description="Activity for the selected season, live contract balances and a verification checker."
        actions={
          <>
            <SeasonTabs />
            <RefreshButton onClick={refresh} busy={isRefreshing} />
          </>
        }
      />

      <section aria-labelledby="season-activity">
        <h2
          id="season-activity"
          className="mb-3 text-[12px] font-bold uppercase tracking-wider text-fg-soft"
        >
          {seasonName} activity
        </h2>
        {isLoading ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <div
                key={i}
                className="h-24 animate-pulse rounded-2xl bg-paper"
              />
            ))}
          </div>
        ) : error || !t ? (
          <p className="rounded-2xl bg-paper p-6 text-center text-[13px] text-fg-soft shadow-sm">
            Couldn&apos;t load season activity. Try refreshing.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <AdminStat
              label="New users"
              value={whole(t.newUsers)}
              hint="Joined in this range"
            />
            <AdminStat
              label="Newly verified"
              value={whole(t.newVerified)}
              hint={`${whole(t.newOnwardVerified)} verified through Onward`}
              accent
            />
            <AdminStat
              label="Rounds played"
              value={whole(t.roundsPlayed)}
              hint={`${whole(t.players)} players`}
            />
            <AdminStat
              label="Lessons finished"
              value={whole(t.lessonsCompleted)}
              hint={`${whole(t.learners)} learners`}
            />
            <AdminStat label="Points earned" value={whole(t.pointsEarned)} />
            <AdminStat
              label="Transactions"
              value={whole(t.transactions)}
              hint="To or from Onward's contracts"
            />
            <AdminStat
              label="G$ volume"
              value={gd(t.gdVolume)}
              hint={`${whole(t.gdTransfers)} G$ transfers`}
            />
          </div>
        )}
      </section>

      <section aria-labelledby="contract-balances" className="mt-8">
        <h2
          id="contract-balances"
          className="mb-3 text-[12px] font-bold uppercase tracking-wider text-fg-soft"
        >
          Contract balances · live, all time
        </h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <AdminStat
            label="Reserve"
            value={gd(reserve)}
            hint="Available to pay out"
          />
          <AdminStat label="Claimed (points)" value={gd(claimed)} />
          <AdminStat label="Contest paid" value={gd(contest)} />
          <AdminStat
            label="UBI recorded"
            value={gd(ubi)}
            hint="Not counted as volume"
          />
          {data?.gasWallet && (
            <AdminStat
              label="Gas wallet"
              value={`${data.gasWallet.balanceCelo.toLocaleString("en-US", {
                maximumFractionDigits: 2,
              })} CELO`}
              hint={
                data.gasWallet.low
                  ? "Below 20 CELO. Top it up soon."
                  : `${data.gasWallet.sentTodayCelo.toLocaleString("en-US", {
                      maximumFractionDigits: 2,
                    })} of 3 CELO sent today`
              }
            />
          )}
        </div>
      </section>

      <div className="mt-8">
        <VerificationChecker />
      </div>

      <p className="mt-4 px-1 text-[11.5px] leading-relaxed text-fg-dim">
        New users and newly verified count people who joined in the range and
        are verified now. Transactions and G$ volume come from the on-chain
        analytics tables, so run the chain sync for today&apos;s numbers.
        Contract balances come straight from OnwardClaims and can&apos;t be
        split by season.
      </p>
    </div>
  );
}
