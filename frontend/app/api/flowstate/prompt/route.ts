import { NextResponse } from "next/server";
import { requireCompletedProfile } from "@/lib/auth";
import {
  FLOW_EPOCHS,
  FLOW_EPOCHS_END,
  epochsStartedSoFar,
  flowVotesEnabled,
  readFlowVoteHistory,
  readFlowVoteStatuses,
} from "@/lib/onchain/flow-votes";

export const dynamic = "force-dynamic";

const quiet = (reason: string) =>
  NextResponse.json(
    { show: false, reason, epoch: null },
    { headers: { "Cache-Control": "no-store" } },
  );

export async function GET(request: Request) {
  const auth = await requireCompletedProfile(request);
  if ("error" in auth) return auth.error;
  const { user } = auth;

  if (!flowVotesEnabled) return quiet("voting_not_configured");
  if (!user.wallet_address) return quiet("no_wallet");
  if (user.is_verified !== true) return quiet("not_verified");

  const now = Date.now();
  const epoch = epochsStartedSoFar(now);
  if (epoch === 0 || now >= Date.parse(FLOW_EPOCHS_END))
    return quiet("voting_closed");

  const wallet = user.wallet_address.split(":").pop()!.trim().toLowerCase();
  try {
    const [statuses, history] = await Promise.all([
      readFlowVoteStatuses([wallet]),
      readFlowVoteHistory([wallet], FLOW_EPOCHS[epoch - 1]),
    ]);
    const status = statuses.get(wallet) ?? "unknown";
    if (status === "unknown") return quiet("status_unknown");

    if (status === "not_voted" || status === "not_joined") {
      return NextResponse.json(
        { show: true, reason: status, epoch },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const votedThisEpoch = history
      ? (history.get(wallet)?.times ?? 0) > 0
      : true;
    if (!votedThisEpoch) {
      return NextResponse.json(
        { show: true, reason: "no_vote_this_epoch", epoch },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    return quiet("voted");
  } catch (err) {
    console.error("[flowstate/prompt] read failed", err);
    return quiet("read_failed");
  }
}
