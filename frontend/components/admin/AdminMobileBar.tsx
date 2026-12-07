"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Squash as Hamburger } from "hamburger-react";
import { AdminSidebar } from "./AdminSidebar";

export function AdminMobileBar() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open]);

  return (
    <div className="md:hidden">
      <header className="flex items-center justify-between border-b border-fg-soft/10 bg-paper px-5 py-3">
        <Link
          href="/admin/overview"
          className="flex items-center gap-2.5"
          aria-label="Admin overview"
        >
          <Image
            src="/images/mark.png"
            width={44}
            height={44}
            alt="Onward logo"
            priority
          />
          <span className="rounded-full bg-terracotta px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-paper">
            Admin
          </span>
        </Link>
        <div className="-mr-2">
          <Hamburger
            toggled={open}
            toggle={setOpen}
            size={22}
            color="var(--color-indigo)"
            rounded
            label="Toggle admin menu"
            duration={0.3}
          />
        </div>
      </header>

      <div
        aria-hidden
        onClick={() => setOpen(false)}
        className={`fixed inset-0 z-40 bg-indigo/40 backdrop-blur-sm transition-opacity duration-300 ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Admin menu"
        className={`fixed left-0 top-0 z-50 h-dvh w-[78%] max-w-75 transition-transform duration-300 ease-out ${
          open
            ? "translate-x-0 shadow-[8px_0_32px_rgba(28,19,61,0.25)]"
            : "pointer-events-none -translate-x-full"
        }`}
      >
        <AdminSidebar onNavigate={() => setOpen(false)} />
      </div>
    </div>
  );
}
