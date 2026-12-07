
DROP FUNCTION IF EXISTS public.admin_partner_overview(timestamptz, timestamptz);

CREATE FUNCTION public.admin_partner_overview(
  p_start timestamptz DEFAULT NULL,
  p_end   timestamptz DEFAULT NULL
)
RETURNS TABLE (
  partner_id          uuid,
  display_name        text,
  wallet_address      text,
  label               text,
  active              boolean,
  added_at            timestamptz,
  share_token         text,
  referred            bigint,
  verified            bigint,
  verified_on_onward  bigint,
  already_verified    bigint,
  joined_before       bigint,
  counted             bigint,
  verified_week       bigint,
  last_joined_at      timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH refs AS (
    SELECT
      u.referred_by_user_id AS partner_id,
      u.created_at,
      (p_start IS NULL OR u.created_at >= p_start)
        AND (p_end IS NULL OR u.created_at < p_end) AS in_range,
      coalesce(u.is_verified, false) AS ok,
      public.is_onward_verified(u.wallet_address, u.is_verified, u.created_at) AS on_onward,
      coalesce(u.onward_verified_at, public.goodid_first_verified_at(u.wallet_address)) AS verified_at
    FROM public.users u
    JOIN public.partners p ON p.user_id = u.referred_by_user_id
  )
  SELECT
    p.user_id,
    pu.display_name,
    pu.wallet_address,
    p.label,
    p.active,
    p.added_at,
    p.share_token,
    count(*) FILTER (WHERE r.in_range),
    count(*) FILTER (WHERE r.in_range AND r.ok),
    count(*) FILTER (WHERE r.in_range AND r.on_onward),
    count(*) FILTER (WHERE r.in_range AND r.ok AND NOT r.on_onward),
    count(*) FILTER (WHERE r.in_range AND r.created_at < p.added_at),
    count(*) FILTER (WHERE r.in_range AND r.on_onward AND r.created_at >= p.added_at),
    count(*) FILTER (WHERE r.on_onward AND r.verified_at >= now() - interval '7 days'),
    max(r.created_at)
  FROM public.partners p
  JOIN public.users pu ON pu.id = p.user_id
  LEFT JOIN refs r ON r.partner_id = p.user_id
  GROUP BY p.user_id, pu.display_name, pu.wallet_address, p.label, p.active, p.added_at, p.share_token
  ORDER BY p.active DESC,
           count(*) FILTER (WHERE r.in_range AND r.on_onward AND r.created_at >= p.added_at) DESC,
           p.added_at;
$$;

REVOKE ALL ON FUNCTION public.admin_partner_overview(timestamptz, timestamptz) FROM public, anon, authenticated;