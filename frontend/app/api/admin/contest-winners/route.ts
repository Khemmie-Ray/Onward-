import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { CONTEST_SLUG } from "@/lib/contest/contest";

const ADMIN_ADDRESSES = new Set(
  [
    "0xe25327d529a722bb05ca7cc495528e2cb2da520f",
    "0x617b8e03d30b26910e2fc783333708061017a379",
  ].map((a) => a.toLowerCase()),
);

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  const walletAddr = (user.wallet_address as string)
    .split(":")
    .pop()!
    .toLowerCase();
  if (!ADMIN_ADDRESSES.has(walletAddr)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { data, error } = await supabaseAdmin
    .from("contest_snapshot")
    .select("user_id, display_name, wallet_address, rank")
    .eq("contest_slug", CONTEST_SLUG)
    .eq("board", "play")
    .order("rank", { ascending: true })
    .limit(31);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ winners: data ?? [] });
}
