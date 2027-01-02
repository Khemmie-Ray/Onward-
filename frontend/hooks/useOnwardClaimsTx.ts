"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  useConnection,
  usePublicClient,
  useSwitchChain,
  useWalletClient,
} from "wagmi";
import type { Abi, Address, Hash } from "viem";
import { celo } from "viem/chains";
import { useAuthFetch } from "@/hooks/useAuthFetch";
import {
  gDollarAbi,
  onwardBadgesAbi,
  onwardClaimsAbi,
  whackStakeAbi,
} from "@/constants/abis";
import { CONTRACT_ADDRESSES } from "@/constants/contracts/address";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type GasPurpose =
  | "claim"
  | "welcome"
  | "badge"
  | "streak"
  | "stake"
  | "freeze"
  | "restore"
  | "player";

export const BADGES_TARGET = {
  address: CONTRACT_ADDRESSES.onwardBadges,
  abi: onwardBadgesAbi,
} as const;

export const GDOLLAR_TARGET = {
  address: CONTRACT_ADDRESSES.gDollar,
  abi: gDollarAbi,
} as const;

export const WHACK_TARGET = {
  address: CONTRACT_ADDRESSES.whackStake,
  abi: whackStakeAbi,
} as const;

export class NoGasError extends Error {
  constructor() {
    super("We couldn't add the small network fee right now.");
  }
}

export function txErrorMessage(err: unknown): string {
  if (err instanceof NoGasError) return err.message;
  const e = err as { shortMessage?: unknown; message?: unknown } | null;
  if (e && typeof e.shortMessage === "string") return e.shortMessage;
  if (e && typeof e.message === "string") return e.message;
  return "";
}

export function isUserRejection(err: unknown): boolean {
  let e: unknown = err;
  for (let i = 0; e && i < 6; i++) {
    const x = e as {
      code?: unknown;
      name?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (x.code === 4001 || x.name === "UserRejectedRequestError") return true;
    if (
      typeof x.message === "string" &&
      /user (rejected|denied|cancell?ed)|rejected the request/i.test(x.message)
    )
      return true;
    e = x.cause;
  }
  return false;
}

export function useOnwardClaimsTx() {
  const client = usePublicClient({ chainId: celo.id });
  const { address, chainId } = useConnection();
  const { data: walletClient } = useWalletClient({ chainId: celo.id });
  const switchChain = useSwitchChain();
  const authFetch = useAuthFetch();

  const chainRef = useRef(chainId);
  const walletRef = useRef(walletClient);
  useEffect(() => {
    chainRef.current = chainId;
    walletRef.current = walletClient;
  }, [chainId, walletClient]);

  const ensureGas = useCallback(
    async (needed: bigint, purpose: GasPurpose, noTopUp = false) => {
      if (!client || !address)
        throw new Error("Celo connection is unavailable.");
      let balance = await client.getBalance({ address });
      if (balance >= needed) return;
      // Used for automatic prompts the user may decline: never top up for those.
      if (noTopUp) throw new NoGasError();
      try {
        await authFetch("/api/gas/prepare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ purpose, needed: needed.toString() }),
        });
      } catch {
        // checked below by reading the balance
      }
      for (let i = 0; i < 12 && balance < needed; i++) {
        await sleep(1500);
        balance = await client.getBalance({ address });
      }
      if (balance < needed) throw new NoGasError();
    },
    [client, address, authFetch],
  );

  const send = useCallback(
    async (
      functionName: string,
      args: readonly unknown[],
      purpose: GasPurpose,
      target: { address: Address; abi: Abi } = {
        address: CONTRACT_ADDRESSES.onwardClaims,
        abi: onwardClaimsAbi,
      },
      opts: { noTopUp?: boolean } = {},
    ): Promise<Hash> => {
      if (!client || !address) throw new Error("Your wallet isn't ready yet.");
      if (chainRef.current !== celo.id) {
        await switchChain.mutateAsync({ chainId: celo.id });
        for (let i = 0; i < 10 && !walletRef.current; i++) await sleep(300);
      }
      const signer = walletRef.current;
      if (!signer)
        throw new Error("Your wallet isn't ready yet. Please try again.");

      const call = {
        account: address,
        address: target.address,
        abi: target.abi,
        functionName,
        args,
      } as const;

      await client.simulateContract(call);
      const gas = await client.estimateContractGas(call);
      const price = await client.getGasPrice();
      await ensureGas((gas * price * 3n) / 2n, purpose, opts.noTopUp);

      return signer.writeContract({
        ...call,
        chain: celo,
        gas: (gas * 6n) / 5n,
      });
    },
    [client, address, switchChain, ensureGas],
  );

  const wait = useCallback(
    async (hash: Hash) => {
      if (!client) return false;
      try {
        const receipt = await client.waitForTransactionReceipt({
          hash,
          timeout: 90_000,
        });
        return receipt.status === "success";
      } catch {
        return false;
      }
    },
    [client],
  );

  return {
    send,
    wait,
    ready: Boolean(client && address),
    canSign: Boolean(walletClient),
  };
}

export async function confirmUntilDone(
  authFetch: (input: string, init?: RequestInit) => Promise<Response>,
  url: string,
  body: Record<string, unknown>,
): Promise<{ status: number; data: Record<string, unknown> }> {
  for (let i = 0; i < 10; i++) {
    const res = await authFetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    if (res.status !== 202) return { status: res.status, data };
    await sleep(3000);
  }
  return { status: 202, data: { pending: true } };
}
