import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { isAdminAddress } from "@/lib/admin";

export async function requireAdmin(request: Request) {
  const auth = await requireAuth(request);
  if ("error" in auth) return auth;
  if (!isAdminAddress(auth.user.wallet_address as string)) {
    return {
      error: NextResponse.json({ error: "Not found" }, { status: 404 }),
    };
  }
  return auth;
}
