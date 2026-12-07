
CREATE TABLE IF NOT EXISTS public.gas_topups (
  id              bigserial PRIMARY KEY,
  user_id         uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  wallet          text NOT NULL,
  purpose         text NOT NULL,
  outcome         text NOT NULL,
  detail          text,
  balance_before  numeric,          -- CELO wei
  balance_after   numeric,          -- CELO wei
  tx_hash         text,
  ready           boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT gas_topups_purpose_check
    CHECK (purpose IN ('claim', 'welcome', 'vote', 'stake', 'ubi', 'freeze', 'restore', 'other')),
  CONSTRAINT gas_topups_outcome_check
    CHECK (outcome IN ('already_sufficient', 'topped', 'faucet_declined', 'faucet_failed', 'error'))
);

CREATE INDEX IF NOT EXISTS gas_topups_created_idx ON public.gas_topups (created_at DESC);
CREATE INDEX IF NOT EXISTS gas_topups_user_idx ON public.gas_topups (user_id);
CREATE INDEX IF NOT EXISTS gas_topups_problem_idx ON public.gas_topups (created_at DESC)
  WHERE outcome IN ('faucet_declined', 'faucet_failed', 'error');

-- Written by the server (service role) only.
ALTER TABLE public.gas_topups ENABLE ROW LEVEL SECURITY;