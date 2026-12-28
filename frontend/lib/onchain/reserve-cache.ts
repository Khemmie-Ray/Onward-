import { unstable_cache } from "next/cache";
import { getReserveG } from "@/lib/onchain/claims";

const cachedReserve = unstable_cache(
  async (): Promise<number> => {
    const reserve = await getReserveG();
    if (reserve === null) throw new Error("reserve read failed");
    return reserve;
  },
  ["claims-reserve-g"],
  { revalidate: 300 },
);

export async function getReserveGCached(): Promise<number | null> {
  try {
    return await cachedReserve();
  } catch {
    return null;
  }
}
