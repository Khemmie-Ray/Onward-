
-- point_claims: which path paid, and until when the user's voucher is valid.
ALTER TABLE public.point_claims
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'signer',
  ADD COLUMN IF NOT EXISTS voucher_deadline timestamptz,
  ADD COLUMN IF NOT EXISTS fallback_reason text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'point_claims_mode_check'
  ) THEN
    ALTER TABLE public.point_claims
      ADD CONSTRAINT point_claims_mode_check CHECK (mode IN ('signer', 'user'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS point_claims_open_vouchers_idx
  ON public.point_claims (voucher_deadline)
  WHERE mode = 'user' AND status IN ('pending', 'submitted');

-- One row per person offered the welcome reward.
CREATE TABLE IF NOT EXISTS public.welcome_rewards (
  user_id      uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  wallet       text NOT NULL,
  amount_g     numeric NOT NULL,
  status       text NOT NULL DEFAULT 'offered',
  offered_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  verified_at  timestamptz,
  claimed_at   timestamptz,
  tx_hash      text,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT welcome_rewards_status_check
    CHECK (status IN ('offered', 'claimed', 'expired'))
);

CREATE INDEX IF NOT EXISTS welcome_rewards_open_idx
  ON public.welcome_rewards (expires_at) WHERE status = 'offered';

ALTER TABLE public.welcome_rewards ENABLE ROW LEVEL SECURITY;

-- gas_topups: record top-ups from Onward's own gas wallet too.
ALTER TABLE public.gas_topups DROP CONSTRAINT IF EXISTS gas_topups_outcome_check;
ALTER TABLE public.gas_topups ADD CONSTRAINT gas_topups_outcome_check
  CHECK (outcome IN (
    'already_sufficient', 'topped', 'faucet_declined', 'faucet_failed', 'error',
    'backup_topped', 'backup_failed'
  ));

-- A refund puts claimed points back: it reverses lifetime_claimed instead of
-- counting as newly earned points. Otherwise unchanged.
CREATE OR REPLACE FUNCTION public.award_points(
  p_user_id uuid,
  p_delta integer,
  p_source point_source,
  p_reference_id text,
  p_metadata jsonb DEFAULT NULL::jsonb
)
RETURNS TABLE(new_balance integer, was_new boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_existing_id uuid;
  v_new_balance integer;
  v_refund boolean := p_source = 'claim_refund';
BEGIN

  SELECT id INTO v_existing_id
  FROM point_transactions
  WHERE user_id = p_user_id
    AND source = p_source
    AND reference_id = p_reference_id;

  IF v_existing_id IS NOT NULL THEN
    SELECT balance INTO v_new_balance
    FROM user_points
    WHERE user_id = p_user_id;
    RETURN QUERY SELECT COALESCE(v_new_balance, 0), false;
    RETURN;
  END IF;

  INSERT INTO point_transactions (user_id, delta, source, reference_id, metadata)
  VALUES (p_user_id, p_delta, p_source, p_reference_id, p_metadata);

  INSERT INTO user_points (user_id, balance, lifetime_earned, lifetime_claimed)
  VALUES (p_user_id, 0, 0, 0)
  ON CONFLICT (user_id) DO NOTHING;

  UPDATE user_points
  SET
    balance = balance + p_delta,
    lifetime_earned = lifetime_earned +
      CASE WHEN p_delta > 0 AND NOT v_refund THEN p_delta ELSE 0 END,
    lifetime_claimed = GREATEST(0, lifetime_claimed +
      CASE
        WHEN v_refund THEN -p_delta
        WHEN p_delta < 0 THEN -p_delta
        ELSE 0
      END),
    updated_at = now()
  WHERE user_id = p_user_id
  RETURNING balance INTO v_new_balance;

  RETURN QUERY SELECT v_new_balance, true;
END;
$function$;