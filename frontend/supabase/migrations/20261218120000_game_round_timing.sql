-- flag_reason: why Submit refused a round (too fast, too late, impossible score).
-- 'flagged' status: a refused round. It still counts toward daily caps and the
-- difficulty rotation, but not toward quests, leaderboards, contests or streaks.

ALTER TABLE public.game_sessions
  ADD COLUMN IF NOT EXISTS began_at timestamptz,
  ADD COLUMN IF NOT EXISTS flag_reason text;

ALTER TABLE public.game_sessions
  DROP CONSTRAINT IF EXISTS game_sessions_status_check;

ALTER TABLE public.game_sessions
  ADD CONSTRAINT game_sessions_status_check
  CHECK (status IN ('pending', 'active', 'submitted', 'expired', 'flagged'));

CREATE INDEX IF NOT EXISTS idx_game_sessions_flagged
  ON public.game_sessions (completed_at DESC)
  WHERE status = 'flagged';