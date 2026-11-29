import type { Address } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { isVerifiedOnchain } from "@/lib/onchain/identity";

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
};

export type PartnerStats = {
  partner: {
    name: string;
    wallet: string;
    label: string | null;
    since: string;
  };
  referrals: PartnerReferral[];
  checkedAt: string;
};

const TOKEN_PATTERN = /^[a-f0-9]{32}$/;

const RECHECK_AFTER_MS = 60 * 60 * 1000;
const MAX_RECHECKS_PER_LOAD = 40;
const RECHECK_CONCURRENCY = 5;

const shortWallet = (w: string) => `${w.slice(0, 6)}…${w.slice(-4)}`;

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
    .select("display_name, wallet_address")
    .eq("id", partner.user_id)
    .maybeSingle();

  await refreshStaleVerifications(partner.user_id);

  const { data: rows, error } = await supabaseAdmin.rpc("partner_referrals", {
    p_partner: partner.user_id,
  });
  if (error) throw new Error(`partner_referrals: ${error.message}`);

  const referrals: PartnerReferral[] = (rows ?? []).map((r) => {
    const status: PartnerReferralStatus = r.verified_on_onward
      ? "verified_onward"
      : r.is_verified
        ? "verified"
        : "not_verified";
    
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
    };
  });

  return {
    partner: {
      name: owner?.display_name?.trim() || "Partner",
      wallet: owner?.wallet_address ?? "",
      label: partner.label,
      since: partner.added_at,
    },
    referrals,
    checkedAt: new Date().toISOString(),
  };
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
