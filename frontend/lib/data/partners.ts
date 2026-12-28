import { unstable_cache } from "next/cache";
import { getAddress, isAddress, type Address } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isVerifiedOnchain } from "@/lib/onchain/identity";
import { publicClient } from "@/lib/onchain/badges";
import {
  FLOW_EPOCH_COUNT,
  FLOW_EPOCHS,
  epochsStartedSoFar,
  flowVotesEnabled,
  readFlowVoteHistory,
  readFlowVoteStatuses,
  type FlowVoteHistory,
  type FlowVoteStatus,
} from "@/lib/onchain/flow-votes";
import { SEASON_START } from "@/lib/season";
import { sectionContentEnabled } from "@/lib/learn/section-content";

export type { FlowVoteStatus, FlowVoteHistory };

export type PartnerReferralStatus =
  | "verified_onward"
  | "verified"
  | "not_verified";

export type PartnerWelcome =
  | { state: "claimed"; at: string }
  | { state: "open"; at: string }
  | { state: "missed"; at: string }
  | { state: "none"; at: null };

export type PartnerReferral = {
  name: string;
  wallet: string;
  joinedAt: string;
  lastActiveAt: string;
  status: PartnerReferralStatus;
  verifiedAt: string | null;
  vote: FlowVoteStatus;
  voteHistory: FlowVoteHistory | null;
  active: boolean | null;
  qualified: boolean | null;
  welcome: PartnerWelcome;
};

export type PartnerMissedReferral = {
  name: string;
  wallet: string;
  triedAt: string;
  reason: string;
};

export type PartnerStats = {
  partner: {
    name: string;
    wallet: string;
    label: string | null;
    since: string;
    referralCode: string | null;
  };
  referrals: PartnerReferral[];
  missed: PartnerMissedReferral[];
  votesEnabled: boolean;
  epochs: { configured: boolean; total: number; soFar: number };
  checkedAt: string;
};

const TOKEN_PATTERN = /^[a-f0-9]{32}$/;

const RECHECK_AFTER_MS = 60 * 60 * 1000;
const MAX_RECHECKS_PER_LOAD = 40;
const RECHECK_CONCURRENCY = 5;

const shortWallet = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

const cachedPartner = unstable_cache(
  async (token: string) => loadPartnerByToken(token),
  ["partner-stats"],
  { revalidate: 300 },
);

export function loadPartnerByTokenCached(
  token: string,
): Promise<PartnerStats | null> {
  return cachedPartner(token);
}

export async function loadPartnerByToken(
  token: string,
): Promise<PartnerStats | null> {
  if (!TOKEN_PATTERN.test(token)) return null;

  const { data: partner } = await supabaseAdmin
    .from("partners")
    .select("user_id, label, added_at, active")
    .eq("share_token", token)
    .maybeSingle();
  if (!partner || !partner.active) return null;

  const { data: owner } = await supabaseAdmin
    .from("users")
    .select("display_name, wallet_address, referral_code")
    .eq("id", partner.user_id)
    .maybeSingle();

  await refreshStaleVerifications(partner.user_id);
  await fillMissingVerifiedDates(partner.user_id);

  const { data: rows, error } = await supabaseAdmin.rpc("partner_referrals", {
    p_partner: partner.user_id,
  });
  if (error) throw new Error(`partner_referrals: ${error.message}`);

  const activity = await loadActivity(partner.user_id);
  const rules = await loadQualifiedRules(partner.user_id);
  const welcomes = await loadWelcomes((rows ?? []).map((r) => r.user_id));

  // Only verified people can vote, so only their ballots are read.
  const verifiedWallets = (rows ?? [])
    .filter((r) => r.is_verified)
    .map((r) => r.wallet_address);
  const [votes, history] = flowVotesEnabled
    ? await Promise.all([
        readFlowVoteStatuses(verifiedWallets).catch((err) => {
          console.error("[partners] flow vote read failed", err);
          return new Map<string, FlowVoteStatus>();
        }),
        readFlowVoteHistory(verifiedWallets, `${SEASON_START}T00:00:00Z`),
      ])
    : [new Map<string, FlowVoteStatus>(), null];
  const voteOf = (wallet: string): FlowVoteStatus =>
    votes.get(wallet.split(":").pop()!.trim().toLowerCase()) ?? "unknown";

  const referrals: PartnerReferral[] = (rows ?? []).map((r) => {
    const status: PartnerReferralStatus = r.verified_on_onward
      ? "verified_onward"
      : r.is_verified
        ? "verified"
        : "not_verified";
    const active = activity ? (activity.get(r.user_id) ?? false) : null;

    const verifiedAt =
      status === "not_verified"
        ? null
        : (r.onward_verified_at ?? r.goodid_verified_at ?? null);
    return {
      name: r.display_name?.trim() || "Unnamed learner",
      wallet: shortWallet(r.wallet_address),
      joinedAt: r.joined_at,
      lastActiveAt: r.last_active_at,
      status,
      verifiedAt,
      vote: r.is_verified ? voteOf(r.wallet_address) : "unknown",
      voteHistory:
        r.is_verified && history
          ? (history.get(
              r.wallet_address.split(":").pop()!.trim().toLowerCase(),
            ) ?? {
              times: 0,
              epochs: [],
            })
          : null,
      active,
      qualified: isQualified(rules?.get(r.user_id), rules),
      welcome: welcomes.get(r.user_id) ?? { state: "none", at: null },
    };
  });

  return {
    partner: {
      name: owner?.display_name?.trim() || "Partner",
      wallet: owner?.wallet_address ?? "",
      label: partner.label,
      since: partner.added_at,
      referralCode: owner?.referral_code ?? null,
    },
    referrals,
    missed: await loadMissedReferrals(partner.user_id),
    votesEnabled: flowVotesEnabled,
    epochs: {
      configured: FLOW_EPOCHS.length > 0,
      total: FLOW_EPOCH_COUNT,
      soFar: epochsStartedSoFar(),
    },
    checkedAt: new Date().toISOString(),
  };
}

type ActivityRow = {
  user_id: string;
  lessons: number;
  legacy_lessons: number;
  rounds: number;
};

async function loadActivity(
  partnerId: string,
): Promise<Map<string, boolean> | null> {
  const { data, error } = await supabaseAdmin.rpc("partner_referral_activity", {
    p_partner: partnerId,
  });
  if (error) {
    console.error("[partners] activity read failed", error.message);
    return null;
  }
  const rows = (data ?? []) as unknown as ActivityRow[];
  const useSections = sectionContentEnabled();
  return new Map(
    rows.map((a) => [
      a.user_id,
      Number(useSections ? a.lessons : a.legacy_lessons) > 0 ||
        Number(a.rounds) > 0,
    ]),
  );
}

const WELCOME_TRACKED_FROM = "2026-12-23T00:00:00Z";

async function loadWelcomes(
  userIds: string[],
): Promise<Map<string, PartnerWelcome>> {
  const out = new Map<string, PartnerWelcome>();
  const now = Date.now();
  for (let i = 0; i < userIds.length; i += 200) {
    const { data, error } = await supabaseAdmin
      .from("welcome_rewards")
      .select("user_id, status, expires_at, claimed_at")
      .in("user_id", userIds.slice(i, i + 200))
      .gte("offered_at", WELCOME_TRACKED_FROM);
    if (error) {
      console.error("[partners] welcome read failed", error.message);
      return out;
    }
    for (const w of data ?? []) {
      if (w.status === "claimed") {
        out.set(w.user_id, {
          state: "claimed",
          at: w.claimed_at ?? w.expires_at,
        });
      } else if (w.status === "offered" && Date.parse(w.expires_at) > now) {
        out.set(w.user_id, { state: "open", at: w.expires_at });
      } else {
        out.set(w.user_id, { state: "missed", at: w.expires_at });
      }
    }
  }
  return out;
}

type QualifiedRow = {
  user_id: string;
  rewarded: boolean;
  kept: boolean;
};

async function loadQualifiedRules(
  partnerId: string,
): Promise<Map<string, QualifiedRow> | null> {
  const { data, error } = await supabaseAdmin.rpc(
    "partner_referral_qualified",
    {
      p_partner: partnerId,
    },
  );
  if (error) {
    console.error("[partners] qualified read failed", error.message);
    return null;
  }
  const rows = (data ?? []) as unknown as QualifiedRow[];
  return new Map(rows.map((q) => [q.user_id, q]));
}

function isQualified(
  row: QualifiedRow | undefined,
  rules: Map<string, QualifiedRow> | null,
): boolean | null {
  if (rules === null) return null;
  if (!row) return false;
  return row.rewarded || row.kept;
}

const MISSED_REASON: Record<string, string> = {
  already_referred: "Was already invited by someone else",
  not_eligible: "Had an Onward account before using your code",
  error: "Failed on our side. We're looking into it",
};

async function loadMissedReferrals(
  partnerId: string,
): Promise<PartnerMissedReferral[]> {
  const { data: attempts, error } = await supabaseAdmin
    .from("referral_attempts")
    .select("user_id, outcome, note, created_at")
    .eq("referrer_id", partnerId)
    .neq("outcome", "attributed")
    .neq("outcome", "self")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) {
    console.error("[partners] referral_attempts read failed", error.message);
    return [];
  }

  const latest = new Map<string, NonNullable<typeof attempts>[number]>();
  for (const a of attempts ?? [])
    if (!latest.has(a.user_id)) latest.set(a.user_id, a);
  if (latest.size === 0) return [];

  const { data: people } = await supabaseAdmin
    .from("users")
    .select("id, display_name, wallet_address, referred_by_user_id")
    .in("id", [...latest.keys()]);

  return (people ?? [])
    .filter((u) => u.referred_by_user_id !== partnerId)
    .map((u) => {
      const a = latest.get(u.id)!;
      const reason =
        a.outcome === "not_eligible" && a.note === "after the claim window"
          ? "Added your code after the 3-day window"
          : (MISSED_REASON[a.outcome] ?? "Couldn't be linked");
      return {
        name: u.display_name?.trim() || "Unnamed learner",
        wallet: shortWallet(u.wallet_address),
        triedAt: a.created_at,
        reason,
      };
    })
    .sort((x, y) => Date.parse(y.triedAt) - Date.parse(x.triedAt));
}

async function refreshStaleVerifications(partnerId: string) {
  const cutoff = new Date(Date.now() - RECHECK_AFTER_MS).toISOString();
  const { data: stale } = await supabaseAdmin
    .from("users")
    .select("id, wallet_address")
    .eq("referred_by_user_id", partnerId)
    .or("is_verified.is.null,is_verified.eq.false")
    .or(`verified_checked_at.is.null,verified_checked_at.lt.${cutoff}`)
    .limit(MAX_RECHECKS_PER_LOAD);

  const queue = [...(stale ?? [])];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      let verified: boolean;
      try {
        verified = await isVerifiedOnchain(next.wallet_address as Address);
      } catch {
        continue;
      }
      await supabaseAdmin
        .from("users")
        .update({
          is_verified: verified,
          verified_checked_at: new Date().toISOString(),
        })
        .eq("id", next.id);
    }
  };
  try {
    await Promise.all(Array.from({ length: RECHECK_CONCURRENCY }, worker));
  } catch (err) {
    console.error("[partners] verification refresh failed", err);
  }
}

const IDENTITY = "0xC361A6E67822a0EDc17D899227dd9FC50BD62F42" as Address;
const LAST_AUTHENTICATED_ABI = [
  {
    name: "lastAuthenticated",
    type: "function",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

async function fillMissingVerifiedDates(partnerId: string) {
  try {
    const { data: missing } = await supabaseAdmin
      .from("users")
      .select("id, wallet_address")
      .eq("referred_by_user_id", partnerId)
      .eq("is_verified", true)
      .is("onward_verified_at", null)
      .limit(MAX_RECHECKS_PER_LOAD);

    await Promise.all(
      (missing ?? []).map(async (u) => {
        const raw = (u.wallet_address as string).split(":").pop()!.trim();
        if (!isAddress(raw, { strict: false })) return;
        try {
          const ts = Number(
            await publicClient.readContract({
              address: IDENTITY,
              abi: LAST_AUTHENTICATED_ABI,
              functionName: "lastAuthenticated",
              args: [getAddress(raw)],
            }),
          );
          if (ts <= 0) return;
          await supabaseAdmin
            .from("users")
            .update({ onward_verified_at: new Date(ts * 1000).toISOString() })
            .eq("id", u.id)
            .is("onward_verified_at", null);
        } catch {
          // RPC failed for this wallet: try again on the next visit.
        }
      }),
    );
  } catch (err) {
    console.error("[partners] filling verification dates failed", err);
  }
}
