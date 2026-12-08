import { NextResponse } from "next/server";
import { sweepExpiredVouchers } from "@/lib/server/user-claims";
import { sweepExpiredWelcomes } from "@/lib/server/welcome";

export const maxDuration = 120;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (
    request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const [vouchers, welcomes] = await Promise.all([
      sweepExpiredVouchers(),
      sweepExpiredWelcomes(),
    ]);
    return NextResponse.json({ vouchers, welcomes });
  } catch (err) {
    console.error("[cron/user-claims] failed", err);
    return NextResponse.json({ error: "Sweep failed" }, { status: 502 });
  }
}
