"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PlayRightPanel } from "./panels/PlayRightPanel";
import { GameRightPanel } from "./panels/GameRightPanel";
import { BoardRightPanel } from "./panels/BoardRightPanel";
import { ProfileRightPanel } from "./panels/ProfileRightPanel";
import { WalletRightPanel } from "./panels/WalletRightPanel";
import { LearnTrackRightPanel } from "./panels/LearnTrackRightPanel";
import { StatBar } from "./StatBar";
import { VoteCard } from "./VoterCard";
import { StreakNudgeCard } from "./StreakNudgeCard";

type PanelEntry = {
  match: (pathname: string) => boolean;
  render: () => ReactNode;
};

const RIGHT_PANELS: PanelEntry[] = [
  { match: (p) => p.startsWith("/play/"), render: () => <GameRightPanel /> },
  {
    match: (p) => p === "/play" || p === "/learn" || p === "/courses",
    render: () => <PlayRightPanel />,
  },
  {
    match: (p) => p.startsWith("/learn/"),
    render: () => <LearnTrackRightPanel />,
  },
  {
    match: (p) => p === "/board" || p.startsWith("/board/"),
    render: () => <BoardRightPanel />,
  },
  {
    match: (p) => p === "/profile" || p.startsWith("/profile/"),
    render: () => <ProfileRightPanel />,
  },
  {
    match: (p) => p === "/wallet" || p.startsWith("/wallet/"),
    render: () => <WalletRightPanel />,
  },
];

const findPanel = (pathname: string) =>
  RIGHT_PANELS.find((e) => e.match(pathname)) ?? null;

export function hasRightPanel(pathname: string): boolean {
  return findPanel(pathname) !== null;
}

export function RightPanelContent() {
  const pathname = usePathname();
  const entry = findPanel(pathname);
  if (!entry) return null;
  return (
    <>
      <StatBar />
      <VoteCard />
      <StreakNudgeCard />
      {entry.render()}
    </>
  );
}

export function RightPanelOutlet() {
  const pathname = usePathname();
  const entry = findPanel(pathname);
  if (!entry) return null;

  return (
    <aside className="no-scrollbar hidden h-full w-full flex-col gap-3 overflow-y-auto py-6 px-4 lg:flex md:flex">
      <StatBar />
      <VoteCard />
      <StreakNudgeCard />
      {entry.render()}
    </aside>
  );
}
