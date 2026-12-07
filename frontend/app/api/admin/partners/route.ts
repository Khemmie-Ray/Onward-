import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/server/admin-guard";
import { parseSeasonKey, seasonBounds } from "@/lib/season";
import {
  flowVotesEnabled,
  readFlowVoteStatuses,
} from "@/lib/onchain/flow-votes";

export const dynamic = "force-dynamic";

export type AdminPartnerRow = {
  id: string;
  name: string;
  wallet: string;
  label: string | null;
  active: boolean;
  addedAt: string;
  link: string;
  lastJoinedAt: string | null;
  referred: number;
  verified: number;
  verifiedOnOnward: number;
  alreadyVerified: number;
  joinedBefore: number;
  counted: number;
  verifiedThisWeek: number;
  voting: number;
  notVoting: number;
};

export type AdminPartnersResponse = {
  partners: AdminPartnerRow[];
  votesEnabled: boolean;
  checkedAt: string;
};

export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("error" in auth) return auth.error;

  const key = parseSeasonKey(new URL(request.url).searchParams.get("season"));
  const { data, error } = await supabaseAdmin.rpc(
    "admin_partner_overview",
    seasonBounds(key),
  );
  if (error) {
    console.error("[admin/partners] overview failed", error);
    return NextResponse.json(
      { error: "Couldn't load partner stats. Please try again." },
      { status: 500 },
    );
  }

  const votes = await loadVoteCounts(
    (data ?? []).map((r) => r.partner_id),
    seasonBounds(key),
  );

  const origin = new URL(request.url).origin;
  const partners: AdminPartnerRow[] = (data ?? []).map((r) => ({
    id: r.partner_id,
    name: r.display_name?.trim() || "Unnamed partner",
    wallet: r.wallet_address,
    label: r.label,
    active: r.active,
    addedAt: r.added_at,
    link: `${origin}/partners/${r.share_token}`,
    lastJoinedAt: r.last_joined_at,
    referred: Number(r.referred),
    verified: Number(r.verified),
    verifiedOnOnward: Number(r.verified_on_onward),
    alreadyVerified: Number(r.already_verified),
    joinedBefore: Number(r.joined_before),
    counted: Number(r.counted),
    verifiedThisWeek: Number(r.verified_week),
    voting: votes.get(r.partner_id)?.voting ?? 0,
    notVoting: votes.get(r.partner_id)?.notVoting ?? 0,
  }));

  const body: AdminPartnersResponse = {
    partners,
    votesEnabled: flowVotesEnabled,
    checkedAt: new Date().toISOString(),
  };
  return NextResponse.json(body);
}

async function loadVoteCounts(
  partnerIds: string[],
  range: { p_start: string | null; p_end: string | null },
): Promise<Map<string, { voting: number; notVoting: number }>> {
  const counts = new Map<string, { voting: number; notVoting: number }>();
  if (!flowVotesEnabled || partnerIds.length === 0) return counts;

  try {
    const rows: { wallet_address: string; referred_by_user_id: string }[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      let q = supabaseAdmin
        .from("users")
        .select("wallet_address, referred_by_user_id")
        .in("referred_by_user_id", partnerIds)
        .eq("is_verified", true)
        .order("id")
        .range(from, from + PAGE - 1);
      if (range.p_start) q = q.gte("created_at", range.p_start);
      if (range.p_end) q = q.lt("created_at", range.p_end);
      const { data, error } = await q;
      if (error) throw error;
      rows.push(...((data ?? []) as typeof rows));
      if (!data || data.length < PAGE) break;
    }

    const statuses = await readFlowVoteStatuses(
      rows.map((r) => r.wallet_address),
    );
    for (const r of rows) {
      const status = statuses.get(
        r.wallet_address.split(":").pop()!.trim().toLowerCase(),
      );
      const c = counts.get(r.referred_by_user_id) ?? {
        voting: 0,
        notVoting: 0,
      };
      if (status === "voting") c.voting += 1;
      else if (status === "not_voted" || status === "not_joined")
        c.notVoting += 1;
      counts.set(r.referred_by_user_id, c);
    }
  } catch (err) {
    console.error("[admin/partners] flow vote counts failed", err);
  }
  return counts;
}
