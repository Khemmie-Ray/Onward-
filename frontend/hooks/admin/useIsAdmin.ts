"use client";

import { useMemo } from "react";
import { useConnection } from "wagmi";
import { isAdminAddress } from "@/lib/admin";

export function useIsAdmin(): {
  isAdmin: boolean;
  address: string | undefined;
  ready: boolean;
} {
  const { address, status } = useConnection();

  return useMemo(() => {
    const ready = status === "connected" || status === "disconnected";
    return { isAdmin: isAdminAddress(address), address, ready };
  }, [address, status]);
}
