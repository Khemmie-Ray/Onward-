
CREATE OR REPLACE FUNCTION public.partner_referral_activity(p_partner uuid)
RETURNS TABLE (
  user_id         uuid,
  lessons         bigint,
  legacy_lessons  bigint,
  rounds          bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    u.id,
    (SELECT count(*) FROM public.section_completions sc WHERE sc.user_id = u.id),
    (SELECT count(*) FROM public.learn_completions lc WHERE lc.user_id = u.id),
    (SELECT count(*) FROM public.game_sessions g
      WHERE g.user_id = u.id AND g.status = 'submitted')
  FROM public.users u
  WHERE u.referred_by_user_id = p_partner;
$$;

REVOKE ALL ON FUNCTION public.partner_referral_activity(uuid) FROM public, anon, authenticated;