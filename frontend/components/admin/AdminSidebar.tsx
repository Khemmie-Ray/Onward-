"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useConnection } from "wagmi";
import {
  ArrowLeft,
  FileText,
  Handshake,
  LayoutDashboard,
  LogOut,
  Trophy,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import { HOME_ROUTE } from "@/lib/nav/routes";
import { useOnwardLogout } from "@/hooks/useOnwardLogout";

type AdminLink = { href: string; label: string; icon: LucideIcon };

export const ADMIN_LINKS: AdminLink[] = [
  { href: "/admin/overview", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/referral", label: "Referrals", icon: UserPlus },
  { href: "/admin/partners", label: "Partners", icon: Handshake },
  { href: "/admin/contest", label: "Contest", icon: Trophy },
  { href: "/admin/content", label: "Content", icon: FileText },
];

const isActive = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

export function AdminSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { address } = useConnection();
  const logout = useOnwardLogout();
  const shortAddress = address
    ? `${address.slice(0, 6)}…${address.slice(-4)}`
    : "";

  return (
    <aside className="flex h-full w-full shrink-0 flex-col overflow-y-auto bg-blue px-4 py-6">
      <div className="mb-14 flex flex-col items-start gap-3">
        <Link
          href="/admin/overview"
          onClick={onNavigate}
          aria-label="Admin overview"
        >
          <Image
            src="/images/wb-logo.png"
            width={150}
            height={150}
            alt="Onward logo"
            priority
          />
        </Link>
        <span className="rounded-full bg-terracotta px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-paper">
          Admin
        </span>
      </div>

      <nav aria-label="Admin">
        <ul className="flex flex-col gap-1.5">
          {ADMIN_LINKS.map((link) => {
            const active = isActive(pathname, link.href);
            const Icon = link.icon;
            return (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-full px-4 py-2.5 text-[14px] font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint ${
                    active
                      ? "bg-mint text-blue shadow-sm"
                      : "text-paper/75 hover:bg-paper/10 hover:text-paper"
                  }`}
                >
                  <Icon
                    size={17}
                    strokeWidth={active ? 2.5 : 2.2}
                    className="shrink-0"
                  />
                  {link.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="mt-auto flex flex-col gap-3 pt-6">
        <Link
          href={HOME_ROUTE}
          onClick={onNavigate}
          className="flex items-center gap-3 rounded-full px-4 py-2.5 text-[14px] font-semibold text-paper/75 transition hover:bg-paper/10 hover:text-paper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint"
        >
          <ArrowLeft size={17} strokeWidth={2.2} className="shrink-0" />
          Back to app
        </Link>

        {shortAddress && (
          <div className="rounded-[20px] bg-mint px-4 py-3 text-center">
            <p className="text-[11px] font-bold uppercase tracking-wider text-blue/70">
              Signed in as admin
            </p>
            <p className="mt-0.5 truncate font-mono text-[12px] text-blue">
              {shortAddress}
            </p>
          </div>
        )}

        <div className="border-t border-paper/20" />
        <button
          type="button"
          onClick={() => void logout()}
          className="flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-[14px] font-semibold text-paper transition-colors hover:bg-paper/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mint"
        >
          <LogOut size={17} strokeWidth={2.2} className="shrink-0" />
          Sign out
        </button>
      </div>
    </aside>
  );
}
