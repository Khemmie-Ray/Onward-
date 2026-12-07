"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import {
  DEFAULT_SEASON,
  SEASONS,
  getSeason,
  type SeasonKey,
} from "@/lib/season";

type AdminSeasonValue = {
  season: SeasonKey;
  setSeason: (key: SeasonKey) => void;
};

const AdminSeasonContext = createContext<AdminSeasonValue | null>(null);

export function AdminSeasonProvider({ children }: { children: ReactNode }) {
  const [season, setSeason] = useState<SeasonKey>(DEFAULT_SEASON);
  return (
    <AdminSeasonContext.Provider value={{ season, setSeason }}>
      {children}
    </AdminSeasonContext.Provider>
  );
}

export function useAdminSeason(): AdminSeasonValue {
  const ctx = useContext(AdminSeasonContext);
  if (!ctx)
    throw new Error("useAdminSeason must be used inside AdminSeasonProvider");
  return ctx;
}

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

export function seasonRangeText(key: SeasonKey): string {
  const s = getSeason(key);
  if (!s.start) return "Since launch";
  if (!s.end) return `${day(s.start)} to now`;
  const last = new Date(`${s.end}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() - 1);
  return `${day(s.start)} to ${day(last.toISOString().slice(0, 10))}`;
}

export function SeasonTabs() {
  const { season, setSeason } = useAdminSeason();
  return (
    <div className="flex flex-col items-start gap-1.5 sm:items-end">
      <div
        role="tablist"
        aria-label="Season"
        className="inline-flex gap-1 rounded-full bg-paper p-1 shadow-sm"
      >
        {SEASONS.map((s) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={season === s.key}
            onClick={() => setSeason(s.key)}
            className={`rounded-full px-3.5 py-1.5 text-[12.5px] font-bold whitespace-nowrap transition active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo ${
              season === s.key
                ? "bg-indigo text-paper"
                : "text-fg-soft hover:text-indigo"
            }`}
          >
            {s.short}
          </button>
        ))}
      </div>
      <p className="text-[11.5px] text-fg-soft">{seasonRangeText(season)}</p>
    </div>
  );
}
