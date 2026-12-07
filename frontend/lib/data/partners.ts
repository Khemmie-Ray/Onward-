// frontend/lib/data/partners.ts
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

export type { FlowVoteStatus, FlowVoteHistory };

// Types are shared with the client component, which imports them with
// `import type`, so none of this file's server code reaches the browser.
export type PartnerReferralStatus =
  | "verified_onward"
  | "verified"
  | "not_verified";

export type PartnerReferral = {
  name: string;
  wallet: string; // shortened, never the full address
  joinedAt: string;
  lastActiveAt: string;
  status: PartnerReferralStatus;
  verifiedAt: string | null;
  /** Flow State vote for Onward. "unknown" for unverified people (they can't vote). */
  vote: FlowVoteStatus;
  /** Times they voted for Onward this season, and which epochs. null = unknown. */
  voteHistory: FlowVoteHistory | null;
};

/** Someone who used the partner's code but couldn't be counted, and why. */
export type PartnerMissedReferral = {
  name: string;
  wallet: string; // shortened
  triedAt: string;
  reason: string;
};

export type PartnerStats = {
  // wallet is the partner's own full address, so they can confirm the page is theirs.
  partner: {
    name: string;
    wallet: string;
    label: string | null;
    since: string;
    referralCode: string | null;
  };
  referrals: PartnerReferral[];
  /** Code used but not counted (account already existed, already invited, ...). */
  missed: PartnerMissedReferral[];
  /** False until Onward's Flow State recipient is set: the vote column is hidden. */
  votesEnabled: boolean;
  /** Epochs configured (FLOW_EPOCHS), how many in the season, how many started. */
  epochs: { configured: boolean; total: number; soFar: number };
  checkedAt: string;
};

// Share tokens are 32 lowercase hex characters (see new_partner_token()).
const TOKEN_PATTERN = /^[a-f0-9]{32}$/;

// Unverified referrals older than this get a fresh on-chain check, so a
// partner sees people who verified since the last visit.
const RECHECK_AFTER_MS = 60 * 60 * 1000;
const MAX_RECHECKS_PER_LOAD = 40;
const RECHECK_CONCURRENCY = 5;

const shortWallet = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

/**
 * Stats for the partner whose share link this is, or null when the token is
 * malformed, unknown or switched off (the page then shows a 404).
 */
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
    // Onward's own record first, then the GoodID event on Celo.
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
