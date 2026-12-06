import { NextResponse } from "next/server";
import type { Address } from "viem";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { mintModuleBadge } from "@/lib/onchain/badges";

/**
 * One-off backfill: mint the badges that never minted.
 *
 * Between 2026-07-07 and 2026-07-08 the badge reserve ran dry, so
 * processCompletion() reverted with InsufficientReserve() and took the badge
 * mint down with the G$ transfer. Those users completed modules and earned
 * points but hold no badge. This mints them via the standalone mint(), which
 * has no reserve dependency.
 *
 * Idempotent: mintModuleBadge pre-checks earnedTokenId and skips users who
 * already hold the badge, so re-running is safe. Mints are sequential with a
 * short delay to avoid nonce collisions and RPC rate limits.
 *
 * Usage:
 *   curl -H "Authorization: Bearer $CRON_SECRET" \
 *     http://localhost:3000/api/admin/backfill-badges
 *
 * Add ?dry=1 to preview without minting.
 */

const DELAY_MS = 1500;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const dryRun = new URL(request.url).searchParams.get("dry") === "1";

  const { data: rows, error } = await supabaseAdmin
    .from("module_completions")
    .select("id, user_id, module_id, completed_at, modules(slug), users(wallet_address)")
    .is("badge_token_id", null)
    .order("completed_at", { ascending: true });

  if (error) {
    console.error("[backfill-badges] query failed", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!rows || rows.length === 0) {
    return NextResponse.json({ message: "Nothing to backfill", count: 0 });
  }

  type Row = {
    id: string;
    user_id: string;
    module_id: string;
    completed_at: string;
    modules: { slug: string } | { slug: string }[] | null;
    users: { wallet_address: string } | { wallet_address: string }[] | null;
  };

  const targets = (rows as unknown as Row[]).map((r) => {
    const mod = Array.isArray(r.modules) ? r.modules[0] : r.modules;
    const usr = Array.isArray(r.users) ? r.users[0] : r.users;
    return {
      completionId: r.id,
      wallet: usr?.wallet_address ?? null,
      slug: mod?.slug ?? null,
      completedAt: r.completed_at,
    };
  });

  if (dryRun) {
    return NextResponse.json({
      dry_run: true,
      count: targets.length,
      targets,
    });
  }

  const results: Array<{
    wallet: string | null;
    slug: string | null;
    status: string;
    tokenId?: string;
    txHash?: string | null;
    error?: string;
  }> = [];

  for (const t of targets) {
    if (!t.wallet || !t.slug) {
      results.push({
        wallet: t.wallet,
        slug: t.slug,
        status: "skipped_missing_data",
      });
      continue;
    }

    try {
      const result = await mintModuleBadge({
        userWallet: t.wallet as Address,
        moduleSlug: t.slug,
      });

      // Write the on-chain result back so the profile badge reader and any
      // future backfill see this as done.
      const { error: updErr } = await supabaseAdmin
        .from("module_completions")
        .update({
          badge_token_id: result.badgeTokenId.toString(),
          reward_tx_hash: result.txHash,
        })
        .eq("id", t.completionId);

      if (updErr) {
        console.error("[backfill-badges] db update failed", t, updErr);
        results.push({
          wallet: t.wallet,
          slug: t.slug,
          status: "minted_but_db_update_failed",
          tokenId: result.badgeTokenId.toString(),
          txHash: result.txHash,
          error: updErr.message,
        });
      } else {
        results.push({
          wallet: t.wallet,
          slug: t.slug,
          status: result.alreadyMinted ? "already_held" : "minted",
          tokenId: result.badgeTokenId.toString(),
          txHash: result.txHash,
        });
      }
    } catch (err) {
      console.error("[backfill-badges] mint failed", t, err);
      results.push({
        wallet: t.wallet,
        slug: t.slug,
        status: "failed",
        error: err instanceof Error ? err.message : "unknown",
      });
    }

    await sleep(DELAY_MS);
  }

  const summary = {
    total: results.length,
    minted: results.filter((r) => r.status === "minted").length,
    already_held: results.filter((r) => r.status === "already_held").length,
    failed: results.filter((r) => r.status === "failed").length,
  };

  return NextResponse.json({ summary, results });
}