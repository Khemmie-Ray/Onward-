"use client";

import { HOME_ROUTE } from "@/lib/nav/routes";
import { useEffect } from "react";
import { useConnection } from "wagmi";
import { useSession } from "next-auth/react";
import { useSiweAuth } from "@/hooks/useSiweAuth";

const attemptedAddresses = new Set<string>();
let inFlight = false;

const TRIES_KEY = "onward_siwe_tries";
const MAX_TRIES = 3;
const RETRY_GAP_MS = 30_000;

type Tries = Record<string, { n: number; last: number }>;

function readTries(): Tries {
  try {
    return JSON.parse(sessionStorage.getItem(TRIES_KEY) ?? "{}") as Tries;
  } catch {
    return {};
  }
}

function writeTries(tries: Tries) {
  try {
    sessionStorage.setItem(TRIES_KEY, JSON.stringify(tries));
  } catch {
    // storage blocked: the in-memory guard still stops tight loops
  }
}

export function resetSiweGate() {
  attemptedAddresses.clear();
  inFlight = false;
  try {
    sessionStorage.removeItem(TRIES_KEY);
  } catch {
    // nothing to clear
  }
}

export function SiweGate() {
  const { isConnected, address } = useConnection();
  const { data: session, status } = useSession();
  const { signInWithEthereum } = useSiweAuth();

  useEffect(() => {
    if (!isConnected || !address) return;
    if (status === "loading" || inFlight) return;

    const sessionAddress = session?.address?.toLowerCase();
    const connectedAddress = address.toLowerCase();
    const sessionMatchesWallet =
      status === "authenticated" && sessionAddress === connectedAddress;

    if (sessionMatchesWallet) {
      const tries = readTries();
      if (tries[connectedAddress]) {
        delete tries[connectedAddress];
        writeTries(tries);
      }
      return;
    }

    if (attemptedAddresses.has(connectedAddress)) return;

    const tries = readTries();
    const prev = tries[connectedAddress] ?? { n: 0, last: 0 };
    if (prev.n >= MAX_TRIES) {
      console.warn(
        "[SiweGate] stopped after",
        MAX_TRIES,
        "sign-in attempts for",
        connectedAddress,
      );
      return;
    }
    if (prev.n > 0 && Date.now() - prev.last < RETRY_GAP_MS) return;
    tries[connectedAddress] = { n: prev.n + 1, last: Date.now() };
    writeTries(tries);

    console.log("[SiweGate] FIRING SIWE for", connectedAddress, {
      status,
      sessionAddress,
      reason:
        status === "authenticated" ? "stale-session-mismatch" : "no-session",
    });

    attemptedAddresses.add(connectedAddress);
    inFlight = true;

    signInWithEthereum()
      .then((ok) => {
        console.log("[SiweGate] SIWE result:", ok);
        if (ok) {
          window.location.assign(HOME_ROUTE);
        } else {
          attemptedAddresses.delete(connectedAddress);
        }
      })
      .catch((e) => {
        console.error("[SiweGate] SIWE failed", e);
        attemptedAddresses.delete(connectedAddress);
      })
      .finally(() => {
        inFlight = false;
      });
  }, [isConnected, address, status, session, signInWithEthereum]);

  return null;
}
