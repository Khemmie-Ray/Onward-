import { getAddress, isAddress, zeroAddress, type Address } from "viem";
import { publicClient } from "./badges";
import { FLOW_ABI, FLOW_COUNCIL, PROJECT_RECIPIENT } from "./flowstate";

export type FlowVoteStatus = "voting" | "not_voted" | "not_joined" | "unknown";

const bare = (w: string) => w.split(":").pop()!.trim();

export const flowVotesEnabled = PROJECT_RECIPIENT !== zeroAddress;

export async function readFlowVoteStatuses(
  wallets: string[],
): Promise<Map<string, FlowVoteStatus>> {
  const out = new Map<string, FlowVoteStatus>();
  const addresses = [
    ...new Set(
      wallets
        .map(bare)
        .filter((w) => isAddress(w, { strict: false }))
        .map((w) => getAddress(w)),
    ),
  ];
  if (!flowVotesEnabled) {
    for (const a of addresses) out.set(a.toLowerCase(), "unknown");
    return out;
  }

  const target = PROJECT_RECIPIENT.toLowerCase();
  const results = await Promise.allSettled(
    addresses.map(async (account: Address) => {
      const [voter, votes] = await Promise.all([
        publicClient.readContract({
          address: FLOW_COUNCIL,
          abi: FLOW_ABI,
          functionName: "getVoter",
          args: [account],
        }),
        publicClient.readContract({
          address: FLOW_COUNCIL,
          abi: FLOW_ABI,
          functionName: "getVotes",
          args: [account],
        }),
      ]);
      const onOnward = votes.some(
        (v) => v.recipient.toLowerCase() === target && v.amount > 0n,
      );
      const status: FlowVoteStatus = onOnward
        ? "voting"
        : voter.votingPower > 0n
          ? "not_voted"
          : "not_joined";
      return status;
    }),
  );

  results.forEach((r, i) => {
    out.set(
      addresses[i].toLowerCase(),
      r.status === "fulfilled" ? r.value : "unknown",
    );
  });
  return out;
}

const FLOW_SUBGRAPH =
  "https://api.goldsky.com/api/public/project_cmbkdj2bd7cr601uwafoe4u3y/subgraphs/flow-council-celo/v0.4.2/gn";

export const FLOW_EPOCHS: string[] = [
  "2026-11-18T12:00:00Z",
  "2026-12-02T12:00:00Z",
  "2026-12-16T12:00:00Z",
  "2027-01-06T12:00:00Z",
  "2027-01-20T12:00:00Z",
  "2027-02-03T12:00:00Z",
];

export const FLOW_EPOCHS_END = "2027-02-17T12:00:00Z";
export const FLOW_EPOCH_COUNT = FLOW_EPOCHS.length;

export function epochsStartedSoFar(now = Date.now()): number {
  return FLOW_EPOCHS.filter((d) => Date.parse(d) <= now).length;
}

export type FlowVoteHistory = {
  times: number;
  epochs: number[];
};

const epochStarts = FLOW_EPOCHS.map((d) => Date.parse(d) / 1000);
const epochsEnd = Date.parse(FLOW_EPOCHS_END) / 1000;

function epochOf(ts: number): number | null {
  if (ts >= epochsEnd) return null;
  let found: number | null = null;
  epochStarts.forEach((start, i) => {
    if (ts >= start) found = i + 1;
  });
  return found;
}

const VOTES_QUERY = `
  query OnwardVotes($recipient: String!, $voters: [Bytes!], $since: BigInt!, $skip: Int!) {
    votes(
      first: 1000
      skip: $skip
      orderBy: createdAtTimestamp
      where: { recipient: $recipient, votedBy_in: $voters, createdAtTimestamp_gte: $since, amount_gt: "0" }
    ) {
      votedBy
      createdAtTimestamp
    }
  }
`;

export async function readFlowVoteHistory(
  wallets: string[],
  since: string,
): Promise<Map<string, FlowVoteHistory> | null> {
  const out = new Map<string, FlowVoteHistory>();
  if (!flowVotesEnabled) return null;

  const voters = [
    ...new Set(
      wallets
        .map(bare)
        .filter((w) => isAddress(w, { strict: false }))
        .map((w) => w.toLowerCase()),
    ),
  ];
  if (voters.length === 0) return out;

  const recipient = `${FLOW_COUNCIL.toLowerCase()}-${PROJECT_RECIPIENT.toLowerCase()}`;
  const sinceSec = Math.floor(Date.parse(since) / 1000);
  const BATCH = 200; 

  try {
    for (let b = 0; b < voters.length; b += BATCH) {
      const chunk = voters.slice(b, b + BATCH);
      for (let skip = 0; skip <= 5000; skip += 1000) {
        const res = await fetch(FLOW_SUBGRAPH, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            query: VOTES_QUERY,
            variables: {
              recipient,
              voters: chunk,
              since: String(sinceSec),
              skip,
            },
          }),
          signal: AbortSignal.timeout(10_000),
          cache: "no-store",
        });
        const json = (await res.json().catch(() => null)) as {
          data?: { votes?: { votedBy: string; createdAtTimestamp: string }[] };
        } | null;
        const votes = json?.data?.votes;
        if (!res.ok || !votes)
          throw new Error("Flow State subgraph returned no data");

        for (const v of votes) {
          const key = v.votedBy.toLowerCase();
          const h = out.get(key) ?? { times: 0, epochs: [] };
          h.times += 1;
          const e = epochOf(Number(v.createdAtTimestamp));
          if (e !== null && !h.epochs.includes(e)) h.epochs.push(e);
          out.set(key, h);
        }
        if (votes.length < 1000) break;
      }
    }
  } catch (err) {
    console.error("[flow-votes] history read failed", err);
    return null;
  }
  return out;
}
