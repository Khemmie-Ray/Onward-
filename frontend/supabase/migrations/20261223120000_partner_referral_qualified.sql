
CREATE OR REPLACE FUNCTION public.partner_referral_qualified(
  p_partner uuid,
  p_before  timestamptz
)
RETURNS TABLE (
  user_id        uuid,
  rewarded       boolean,
  active_before  boolean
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
      SELECT 1 FROM public.section_completions sc
      WHERE sc.user_id = u.id AND sc.completed_at < p_before
    )
    OR EXISTS (
      SELECT 1 FROM public.learn_completions lc
      WHERE lc.user_id = u.id AND lc.completed_at < p_before
    )
    OR EXISTS (
      SELECT 1 FROM public.game_sessions g
      WHERE g.user_id = u.id
        AND g.status = 'submitted'
        AND g.started_at < p_before
    )
  FROM public.users u
  WHERE u.referred_by_user_id = p_partner;
$$;

REVOKE ALL ON FUNCTION public.partner_referral_qualified(uuid, timestamptz)
  FROM public, anon, authenticated;