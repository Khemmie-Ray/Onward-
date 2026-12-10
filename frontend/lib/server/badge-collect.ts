import type { Address, Hex } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import {
  earnedBadge,
  mintModuleBadge,
  publicClient,
  signBadgeVoucher,
} from "@/lib/onchain/badges";
import { invalidateBadges } from "@/lib/server/badge-cache";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";

const VOUCHER_TTL_SECONDS = 60 * 60;

type Fail = { ok: false; status: number; error: string };

export type UncollectedBadge = {
  slug: string;
  title: string;
  completed_at: string;
};

type Found = {
  section: { completionId: string; legacyCompletionId: string | null } | null;
  legacy: { completionId: string } | null;
};

async function findCompletion(
  userId: string,
  slug: string,
): Promise<Found | null> {
  const { data: section } = await supabaseAdmin
    .from("course_sections")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (section) {
    const { data: c } = await supabaseAdmin
      .from("section_completions")
      .select("id, legacy_completion_id")
      .eq("user_id", userId)
      .eq("section_id", section.id)
      .maybeSingle();
    if (c) {
      return {
        section: {
          completionId: c.id,
          legacyCompletionId: c.legacy_completion_id,
        },
        legacy: null,
      };
    }
  }

  const { data: mod } = await supabaseAdmin
    .from("learn_modules")
    .select("id")
    .eq("slug", slug)
    .maybeSingle();
  if (mod) {
    const { data: c } = await supabaseAdmin
      .from("learn_completions")
      .select("id")
      .eq("user_id", userId)
      .eq("module_id", mod.id)
      .maybeSingle();
    if (c) return { section: null, legacy: { completionId: c.id } };
  }
  return null;
}

async function recordBadge(
  found: Found,
  tokenId: bigint,
  txHash: string | null,
) {
  const patch = { badge_token_id: tokenId.toString(), badge_tx_hash: txHash };
  if (found.section) {
    await supabaseAdmin
      .from("section_completions")
      .update(patch)
      .eq("id", found.section.completionId)
      .is("badge_token_id", null);
    if (found.section.legacyCompletionId) {
      await supabaseAdmin
        .from("learn_completions")
        .update(patch)
        .eq("id", found.section.legacyCompletionId)
        .is("badge_token_id", null);
    }
  }
  if (found.legacy) {
    await supabaseAdmin
      .from("learn_completions")
      .update(patch)
      .eq("id", found.legacy.completionId)
      .is("badge_token_id", null);
  }
}

/**
 * A voucher so the learner's own wallet mints the badge. If the badge is
 * already on-chain (minted earlier), it's just recorded instead.
 */
export async function issueBadgeVoucher(
  userId: string,
  wallet: Address,
  slug: string,
): Promise<
  | { ok: true; minted: true; token_id: string }
  | {
      ok: true;
      minted: false;
      voucher: {
        contract: Address;
        slug: string;
        deadline: number;
        signature: Hex;
      };
    }
  | Fail
> {
  const found = await findCompletion(userId, slug);
  if (!found)
    return {
      ok: false,
      status: 404,
      error: "Finish this lesson first to earn its badge.",
    };

  try {
    const existing = await earnedBadge(wallet, slug);
    if (existing !== 0n) {
      await recordBadge(found, existing, null);
      return { ok: true, minted: true, token_id: existing.toString() };
    }
    const deadline = Math.floor(Date.now() / 1000) + VOUCHER_TTL_SECONDS;
    const signature = await signBadgeVoucher({
      userWallet: wallet,
      slug,
      deadline,
    });
    return {
      ok: true,
      minted: false,
      voucher: {
        contract: CONTRACT_ADDRESSES.onwardBadges,
        slug,
        deadline,
        signature,
      },
    };
  } catch (err) {
    console.error("[badge-collect] voucher failed", err);
    return { ok: false, status: 502, error: "Network busy, try again." };
  }
}

/** Checks the learner's mint on-chain and records the badge. */
export async function confirmBadge(
  userId: string,
  wallet: Address,
  slug: string,
  txHash: Hex,
): Promise<
  { ok: true; state: "collected" | "pending"; token_id?: string } | Fail
> {
  const found = await findCompletion(userId, slug);
  if (!found) return { ok: false, status: 404, error: "Completion not found" };

  let receipt;
  try {
    receipt = await publicClient.getTransactionReceipt({ hash: txHash });
  } catch {
    return { ok: true, state: "pending" };
  }
  const toBadges =
    receipt.to?.toLowerCase() === CONTRACT_ADDRESSES.onwardBadges.toLowerCase();
  if (receipt.status !== "success" || !toBadges) {
    return {
      ok: false,
      status: 409,
      error: "That transaction didn't mint the badge.",
    };
  }

  const tokenId = await earnedBadge(wallet, slug);
  if (tokenId === 0n) {
    return {
      ok: false,
      status: 409,
      error: "That transaction didn't mint the badge.",
    };
  }
  await recordBadge(found, tokenId, txHash);
  invalidateBadges(wallet);
  return { ok: true, state: "collected", token_id: tokenId.toString() };
}

/** The signer mints it instead (no gas, unverified, or a wallet error). */
export async function fallbackMintBadge(
  userId: string,
  wallet: Address,
  slug: string,
): Promise<{ ok: true; token_id: string; tx_hash: string | null } | Fail> {
  const found = await findCompletion(userId, slug);
  if (!found)
    return {
      ok: false,
      status: 404,
      error: "Finish this lesson first to earn its badge.",
    };
  try {
    const result = await mintModuleBadge({
      userWallet: wallet,
      moduleSlug: slug,
    });
    await recordBadge(found, result.badgeTokenId, result.txHash);
    invalidateBadges(wallet);
    return {
      ok: true,
      token_id: result.badgeTokenId.toString(),
      tx_hash: result.txHash,
    };
  } catch (err) {
    console.error("[badge-collect] fallback mint failed", err);
    return {
      ok: false,
      status: 502,
      error: "Your badge couldn't be minted just now. Try again soon.",
    };
  }
}

/** Finished lessons whose badge hasn't been collected yet, newest first. */
export async function listUncollected(
  userId: string,
): Promise<UncollectedBadge[]> {
  const { data: sections } = await supabaseAdmin
    .from("section_completions")
    .select("completed_at, course_sections(slug, title)")
    .eq("user_id", userId)
    .is("badge_token_id", null)
    .order("completed_at", { ascending: false })
    .limit(50);

  const out = new Map<string, UncollectedBadge>();
  for (const row of sections ?? []) {
    const s = row.course_sections as unknown as {
      slug: string;
      title: string;
    } | null;
    if (s && !out.has(s.slug)) {
      out.set(s.slug, {
        slug: s.slug,
        title: s.title,
        completed_at: row.completed_at,
      });
    }
  }

  // Older module completions, except the ones that only mirror a section.
  const { data: mirrored } = await supabaseAdmin
    .from("section_completions")
    .select("legacy_completion_id")
    .eq("user_id", userId)
    .not("legacy_completion_id", "is", null);
  const mirrors = new Set((mirrored ?? []).map((m) => m.legacy_completion_id));

  const { data: legacy } = await supabaseAdmin
    .from("learn_completions")
    .select("id, completed_at, learn_modules(slug, title)")
    .eq("user_id", userId)
    .is("badge_token_id", null)
    .order("completed_at", { ascending: false })
    .limit(50);
  for (const row of legacy ?? []) {
    if (mirrors.has(row.id)) continue;
    const m = row.learn_modules as unknown as {
      slug: string;
      title: string;
    } | null;
    if (m && !out.has(m.slug)) {
      out.set(m.slug, {
        slug: m.slug,
        title: m.title,
        completed_at: row.completed_at,
      });
    }
  }

  return [...out.values()].sort(
    (a, b) => Date.parse(b.completed_at) - Date.parse(a.completed_at),
  );
}
