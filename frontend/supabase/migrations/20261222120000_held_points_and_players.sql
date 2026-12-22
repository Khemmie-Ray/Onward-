
-- 1. Which completions and rounds have points waiting.
ALTER TABLE public.section_completions
  ADD COLUMN IF NOT EXISTS points_held boolean NOT NULL DEFAULT false;

ALTER TABLE public.game_sessions
  ADD COLUMN IF NOT EXISTS points_held boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS section_completions_points_held_idx
  ON public.section_completions (user_id)
  WHERE points_held;

CREATE INDEX IF NOT EXISTS game_sessions_points_held_idx
  ON public.game_sessions (user_id)
  WHERE points_held;

-- 2. Users who joined the player list on OnwardClaims, one row each.
CREATE TABLE IF NOT EXISTS public.onchain_players (
  user_id    uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  wallet     text NOT NULL,
  tx_hash    text,
  joined_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.onchain_players ENABLE ROW LEVEL SECURITY;

-- 3. Gas checks for joining the player list.
ALTER TABLE public.gas_topups DROP CONSTRAINT IF EXISTS gas_topups_purpose_check;
ALTER TABLE public.gas_topups ADD CONSTRAINT gas_topups_purpose_check
  CHECK (purpose IN (
    'claim', 'welcome', 'vote', 'stake', 'ubi', 'freeze', 'restore', 'other',
    'badge', 'streak', 'player'
  ));