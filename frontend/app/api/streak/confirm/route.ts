import { NextResponse } from "next/server";
import { getAddress, isHex } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { hasClaimedOnchain } from "@/lib/onchain/streak";
import { publicClient } from "@/lib/onchain/badges";

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as {
    day?: number;
    tx_hash?: string;
  } | null;
  const day = Number(body?.day);
  if (!user.wallet_address || !Number.isInteger(day) || !isHex(body?.tx_hash)) {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }
  const wallet = getAddress(user.wallet_address.split(":").pop()!);

  if (await hasClaimedOnchain(wallet, day)) {
    await supabaseAdmin
      .from("streak_reward_claims")
      .update({
        status: "paid",
        tx_hash: body.tx_hash,
        paid_at: new Date().toISOString(),
        error_message: null,
      })
      .eq("user_id", user.id)
      .eq("milestone_day", day)
      .neq("status", "paid");
    return NextResponse.json({ ok: true, state: "paid" });
  }

  try {
    const receipt = await publicClient.getTransactionReceipt({
      hash: body.tx_hash,
    });
    if (receipt.status !== "success") {
      return NextResponse.json(
        { error: "That transaction didn't claim the reward." },
        { status: 409 },
      );
    }
  } catch {
    await supabaseAdmin
      .from("streak_reward_claims")
      .update({ tx_hash: body.tx_hash })
      .eq("user_id", user.id)
      .eq("milestone_day", day)
      .eq("status", "pending");
    return NextResponse.json({ ok: true, state: "pending" }, { status: 202 });
  }
  return NextResponse.json(
    { error: "That transaction didn't claim the reward." },
    { status: 409 },
  );
}
