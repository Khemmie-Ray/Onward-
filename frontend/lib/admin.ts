export const ADMIN_ADDRESSES: readonly string[] = [
  "0xe25327d529a722bb05ca7cc495528e2cb2da520f",
  "0x617b8e03d30b26910e2fc783333708061017a379",
];

export function isAdminAddress(value: string | null | undefined): boolean {
  const bare = value?.split(":").pop()?.trim().toLowerCase();
  return !!bare && ADMIN_ADDRESSES.includes(bare);
}
