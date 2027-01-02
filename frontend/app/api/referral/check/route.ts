import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth-option";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { findReferrer, normalizeReferralCode } from "@/lib/server/referral";

export async function GET(request: Request) {

  const session = await getServerSession(authOptions);
  if (!session?.address) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const code = normalizeReferralCode(
    new URL(request.url).searchParams.get("code"),
  );
  if (!code)
    return NextResponse.json({
      valid: false,
      reason: "That doesn't look like a code",
    });

  const referrer = await findReferrer(code);
  if (!referrer)
    return NextResponse.json({
      valid: false,
      reason: "We can't find that code",
    });
  const { data: me } = await supabaseAdmin
    .from("users")
    .select("id")
    .eq("wallet_address", session.address.toLowerCase())
    .maybeSingle();
  if (me && referrer.id === me.id) {
    return NextResponse.json({ valid: false, reason: "That's your own code" });
  }
  return NextResponse.json({
    valid: true,
    code,
    name: referrer.display_name ?? "an Onward user",
  });
}
