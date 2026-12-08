-- frontend/supabase/migrations/20261208130000_streak_claim_errors.sql
-- Why a streak reward payment failed, so stuck claims can be explained.
ALTER TABLE public.streak_reward_claims
  ADD COLUMN IF NOT EXISTS error_message text;