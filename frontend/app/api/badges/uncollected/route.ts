import { NextResponse } from "next/server";
import { requireCompletedProfile } from "@/lib/auth";
import { listUncollected } from "@/lib/server/badge-collect";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const badges = await listUncollected(auth.user.id);
  return NextResponse.json(
    { badges },
    { headers: { "Cache-Control": "no-store" } },
  );
}
