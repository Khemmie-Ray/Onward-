import { NextResponse } from "next/server";
import { getAddress } from "viem";
import { requireCompletedProfile } from "@/lib/auth";
import { fallbackMintBadge } from "@/lib/server/badge-collect";
import { isRevertedSendFrom } from "@/lib/onchain/reverted";
import { isVerifiedCached } from "@/lib/server/verification-cache";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";

export async function POST(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const body = (await request.json().catch(() => null)) as {
    slug?: string;
    tx_hash?: string;
  } | null;
  if (!user.wallet_address || !body?.slug) {
    return NextResponse.json(
      { error: "Invalid request body" },
      { status: 400 },
    );
  }
  const wallet = getAddress(user.wallet_address.split(":").pop()!);

  const verified = await isVerifiedCached(user.id, wallet, {
    recheckUnverified: true,
  });
  if (
    verified &&
    !(await isRevertedSendFrom(
      wallet,
      CONTRACT_ADDRESSES.onwardBadges,
      body.tx_hash,
    ))
  ) {
    return NextResponse.json(
      {
        error: "Collect this badge from your wallet. Tap Collect to try again.",
      },
      { status: 409 },
    );
  }

  const result = await fallbackMintBadge(user.id, wallet, body.slug);
  if (!result.ok)
    return NextResponse.json(
      { error: result.error },
      { status: result.status },
    );
  return NextResponse.json(result);
}
