export const SEASON_START = "2026-11-16";
export const SEASON_LABEL = "GoodBuilders Season 5";

export type SeasonKey = "s5" | "s4" | "all";

export type Season = {
  key: SeasonKey;
  label: string;
  short: string;
  start: string | null;
  end: string | null;
};

export const SEASONS: Season[] = [
  {
    key: "s5",
    label: SEASON_LABEL,
    short: "Season 5",
    start: SEASON_START,
    end: null,
  },
  {
    key: "s4",
    label: "GoodBuilders Season 4",
    short: "Season 4",
    start: "2026-06-30",
    end: "2026-10-01",
  },
  { key: "all", label: "All time", short: "All time", start: null, end: null },
];

export const DEFAULT_SEASON: SeasonKey = "s5";

export function getSeason(key: SeasonKey): Season {
  return SEASONS.find((s) => s.key === key) ?? SEASONS[0];
}

export function parseSeasonKey(value: string | null | undefined): SeasonKey {
  return SEASONS.some((s) => s.key === value)
    ? (value as SeasonKey)
    : DEFAULT_SEASON;
}

export function seasonBounds(key: SeasonKey): {
  p_start: string | null;
  p_end: string | null;
} {
  const s = getSeason(key);
  return {
    p_start: s.start ? `${s.start}T00:00:00Z` : null,
    p_end: s.end ? `${s.end}T00:00:00Z` : null,
  };
}
