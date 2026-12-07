import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { findReferrer, normalizeReferralCode } from "@/lib/server/referral";

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if ("error" in auth) return auth.error;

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
  if (referrer.id === auth.user.id) {
    return NextResponse.json({ valid: false, reason: "That's your own code" });
  }
  return NextResponse.json({
    valid: true,
    code,
    name: referrer.display_name ?? "an Onward user",
  });
}
