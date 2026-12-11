import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    { error: "Refresh the page, then claim from your wallet." },
    { status: 410 },
  );
}
