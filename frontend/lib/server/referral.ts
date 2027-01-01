import { supabaseAdmin } from "@/lib/supabase/admin";
import { countUserCompletions } from "@/lib/learn/learn-stats";

export const REFERRAL_CODE_PATTERN = /^[A-Z0-9]{8}$/;

export const REFERRAL_CLAIM_WINDOW_HOURS = 72;

export type ReferralSource = "signup" | "claim" | "admin";
export type ReferralOutcome =
  | "attributed"
  | "unknown_code"
  | "self"
  | "already_referred"
  | "not_eligible"
  | "error";

export function normalizeReferralCode(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const fromLink = /[?&]ref=([A-Za-z0-9]+)/i.exec(trimmed)?.[1];
  const code = (fromLink ?? trimmed).toUpperCase();
  return REFERRAL_CODE_PATTERN.test(code) ? code : null;
}

// Codes mix letters and digits, so O/0 and I/1 are easy to swap when a code
// is copied by hand. Every spelling with those swapped, original included.
function lookalikeSpellings(code: string): string[] {
  const swaps: Record<string, string[]> = {
    O: ["O", "0"],
    "0": ["0", "O"],
    I: ["I", "1"],
    "1": ["1", "I"],
  };
  let out = [""];
  for (const ch of code) {
    const options = swaps[ch] ?? [ch];
    out = out.flatMap((start) => options.map((o) => start + o));
  }
  return out;
}

export async function findReferrer(code: string) {
  const { data } = await supabaseAdmin
    .from("users")
    .select("id, display_name, referred_by_user_id")
    .eq("referral_code", code)
    .maybeSingle();
  if (data) return data;

  // No exact match: accept a lookalike only when exactly one account fits.
  const others = lookalikeSpellings(code).filter((c) => c !== code);
  if (others.length === 0) return null;
  const { data: matches } = await supabaseAdmin
    .from("users")
    .select("id, display_name, referred_by_user_id")
    .in("referral_code", others)
    .limit(2);
  return matches && matches.length === 1 ? matches[0] : null;
}

export async function logReferralAttempt(row: {
  userId: string;
  code: string | null;
  referrerId: string | null;
  source: ReferralSource;
  outcome: ReferralOutcome;
  note?: string;
}) {
  const { error } = await supabaseAdmin.from("referral_attempts").insert({
    user_id: row.userId,
    code: row.code,
    referrer_id: row.referrerId,
    source: row.source,
    outcome: row.outcome,
    note: row.note ?? null,
  });
  if (error) console.error("[referral] could not log attempt", error.message);
}

export async function logIneligibleReferral(
  userId: string,
  rawCode: string,
  source: ReferralSource,
  note: string,
) {
  const code = normalizeReferralCode(rawCode);
  const referrer = code ? await findReferrer(code) : null;
  await logReferralAttempt({
    userId,
    code: code ?? rawCode.trim().slice(0, 64),
    referrerId: referrer && referrer.id !== userId ? referrer.id : null,
    source,
    outcome: "not_eligible",
    note,
  });
}

export async function attributeReferral(
  newUserId: string,
  referralCode: string | null,
  source: ReferralSource = "signup",
): Promise<{
  attributed: boolean;
  outcome: ReferralOutcome;
  referrerName: string | null;
}> {
  const code = normalizeReferralCode(referralCode);
  if (!code) {
    if (referralCode?.trim()) {
      await logReferralAttempt({
        userId: newUserId,
        code: referralCode.trim().slice(0, 64),
        referrerId: null,
        source,
        outcome: "unknown_code",
        note: "not a valid code format",
      });
      return { attributed: false, outcome: "unknown_code", referrerName: null };
    }
    return { attributed: false, outcome: "unknown_code", referrerName: null };
  }

  const referrer = await findReferrer(code);
  const log = (outcome: ReferralOutcome, note?: string) =>
    logReferralAttempt({
      userId: newUserId,
      code,
      referrerId: referrer?.id ?? null,
      source,
      outcome,
      note,
    });

  if (!referrer) {
    await log("unknown_code");
    return { attributed: false, outcome: "unknown_code", referrerName: null };
  }
  if (referrer.id === newUserId) {
    await log("self");
    return { attributed: false, outcome: "self", referrerName: null };
  }
  // Two people can't refer each other.
  if (referrer.referred_by_user_id === newUserId) {
    await log("not_eligible", "referrer was invited by this user");
    return { attributed: false, outcome: "not_eligible", referrerName: null };
  }

  // Only attaches if still empty, so a race can't overwrite a referrer.
  const { data: updated, error } = await supabaseAdmin
    .from("users")
    .update({
      referred_by_user_id: referrer.id,
      referred_at: new Date().toISOString(),
    })
    .eq("id", newUserId)
    .is("referred_by_user_id", null)
    .select("id");

  if (error) {
    await log("error", error.message.slice(0, 200));
    return { attributed: false, outcome: "error", referrerName: null };
  }
  if (!updated || updated.length === 0) {
    await log("already_referred");
    return {
      attributed: false,
      outcome: "already_referred",
      referrerName: null,
    };
  }

  await log("attributed");
  return {
    attributed: true,
    outcome: "attributed",
    referrerName: referrer.display_name ?? null,
  };
}

export async function maybeAwardReferralBonus(
  referredUserId: string,
): Promise<{ awarded: boolean }> {
  const REFERRAL_POINTS = 250;

  const { data: referredUser } = await supabaseAdmin
    .from("users")
    .select("referred_by_user_id, wallet_address, is_verified")
    .eq("id", referredUserId)
    .single();

  const referrerId = referredUser?.referred_by_user_id;
  if (!referrerId) return { awarded: false };

  let referredIsVerified = referredUser?.is_verified === true;

  if (!referredIsVerified && referredUser?.wallet_address) {
    try {
      const { isVerifiedOnchainSafe } = await import("@/lib/onchain/identity");
      referredIsVerified = await isVerifiedOnchainSafe(
        referredUser.wallet_address as `0x${string}`,
      );

      if (referredIsVerified) {
        await supabaseAdmin
          .from("users")
          .update({
            is_verified: true,
            verified_checked_at: new Date().toISOString(),
          })
          .eq("id", referredUserId);
      }
    } catch (err) {
      console.error("[maybeAwardReferralBonus] verification check failed", err);
      return { awarded: false };
    }
  }

  if (!referredIsVerified) return { awarded: false };

  const hasActivity = await referredUserHasActivity(referredUserId);
  if (!hasActivity) return { awarded: false };

  const { awardPoints } = await import("@/lib/server/point");

  try {
    await awardPoints({
      userId: referrerId,
      delta: REFERRAL_POINTS,
      source: "referral",
      referenceId: `referral:${referredUserId}`,
      metadata: { referred_user_id: referredUserId },
    });
    return { awarded: true };
  } catch (err) {
    console.error("[maybeAwardReferralBonus] failed", err);
    return { awarded: false };
  }
}

async function referredUserHasActivity(userId: string): Promise<boolean> {
  const [lessonCount, round] = await Promise.all([
    countUserCompletions(userId),
    supabaseAdmin
      .from("game_sessions")
      .select("id", { head: true, count: "exact" })
      .eq("user_id", userId)
      .eq("status", "submitted")
      .limit(1),
  ]);

  const roundCount = round.count ?? 0;
  return lessonCount > 0 || roundCount > 0;
}
