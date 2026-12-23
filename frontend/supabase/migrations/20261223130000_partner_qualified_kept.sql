
CREATE TABLE IF NOT EXISTS public.referral_qualified_kept (
  user_id   uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  kept_at   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_qualified_kept ENABLE ROW LEVEL SECURITY;

INSERT INTO public.referral_qualified_kept (user_id)
SELECT u.id
FROM public.users u
WHERE u.referred_by_user_id IS NOT NULL
  AND u.is_verified IS TRUE
  AND (
    EXISTS (SELECT 1 FROM public.section_completions sc WHERE sc.user_id = u.id)
    OR EXISTS (SELECT 1 FROM public.learn_completions lc WHERE lc.user_id = u.id)
    OR EXISTS (
      SELECT 1 FROM public.game_sessions g
      WHERE g.user_id = u.id AND g.status = 'submitted'
    )
  )
ON CONFLICT (user_id) DO NOTHING;

-- 2. Replace the date-based version from 20261223120000.
DROP FUNCTION IF EXISTS public.partner_referral_qualified(uuid, timestamptz);

CREATE OR REPLACE FUNCTION public.partner_referral_qualified(p_partner uuid)
RETURNS TABLE (
  user_id   uuid,
  rewarded  boolean,
  kept      boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    u.id,
    EXISTS (
      SELECT 1 FROM public.point_transactions pt
      WHERE pt.user_id = p_partner
        AND pt.source = 'referral'
        AND pt.reference_id = 'referral:' || u.id::text
    ),
    EXISTS (
      SELECT 1 FROM public.referral_qualified_kept k WHERE k.user_id = u.id
    )
  FROM public.users u
  WHERE u.referred_by_user_id = p_partner;
$$;

REVOKE ALL ON FUNCTION public.partner_referral_qualified(uuid)
  FROM public, anon, authenticated;