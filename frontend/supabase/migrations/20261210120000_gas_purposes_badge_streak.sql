-- Gas checks for learners collecting badges and claiming streak rewards.
ALTER TABLE public.gas_topups DROP CONSTRAINT IF EXISTS gas_topups_purpose_check;
ALTER TABLE public.gas_topups ADD CONSTRAINT gas_topups_purpose_check
  CHECK (purpose IN (
    'claim', 'welcome', 'vote', 'stake', 'ubi', 'freeze', 'restore', 'other',
    'badge', 'streak'
  ));