-- First GoodID verification seen on Celo for a wallet (NULL if not seen).
CREATE OR REPLACE FUNCTION public.goodid_first_verified_at(p_wallet text)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT min(w.block_time)
  FROM public.chain_whitelist_events w
  WHERE w.address = lower(regexp_replace(coalesce(p_wallet, ''), '^.*:', ''));
$$;

CREATE OR REPLACE FUNCTION public.is_onward_verified(
  p_wallet      text,
  p_is_verified boolean,
  p_joined_at   timestamptz
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT coalesce(p_is_verified, false)
     AND coalesce(public.goodid_first_verified_at(p_wallet) >= p_joined_at, true);
$$;

CREATE OR REPLACE FUNCTION public.admin_partner_overview(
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
    count(*) FILTER (WHERE r.ok AND r.verified_at >= now() - interval '7 days'),
    max(r.created_at)
  FROM public.partners p
  JOIN public.users pu ON pu.id = p.user_id
  LEFT JOIN refs r ON r.partner_id = p.user_id
  GROUP BY p.user_id, pu.display_name, pu.wallet_address, p.label, p.active, p.added_at, p.share_token
  ORDER BY p.active DESC, count(*) FILTER (WHERE r.in_range AND r.ok) DESC, p.added_at;
$$;

CREATE OR REPLACE FUNCTION public.admin_referrer_overview(
  p_start timestamptz DEFAULT NULL,
  p_end   timestamptz DEFAULT NULL
)
RETURNS TABLE (
  referrer_id        uuid,
  referrer_name      text,
  referrer_wallet    text,
  total_invited      bigint,
  quality_referrals  bigint,
  onward_verified    bigint,
  referral_points    bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH refs AS (
    SELECT u.id, u.referred_by_user_id, u.is_verified,
           public.is_onward_verified(u.wallet_address, u.is_verified, u.created_at) AS verified_on_onward
    FROM public.users u
    WHERE u.referred_by_user_id IS NOT NULL
      AND (p_start IS NULL OR u.created_at >= p_start)
      AND (p_end IS NULL OR u.created_at < p_end)
  ),
  active AS (
    SELECT user_id FROM public.learn_completions WHERE user_id IN (SELECT id FROM refs)
    UNION
    SELECT user_id FROM public.section_completions WHERE user_id IN (SELECT id FROM refs)
    UNION
    SELECT user_id FROM public.game_sessions
     WHERE status = 'submitted' AND user_id IN (SELECT id FROM refs)
  ),
  pts AS (
    SELECT t.user_id, sum(t.delta)::bigint AS points
    FROM public.point_transactions t
    WHERE t.source = 'referral'
      AND (p_start IS NULL OR t.created_at >= p_start)
      AND (p_end IS NULL OR t.created_at < p_end)
    GROUP BY t.user_id
  )
  SELECT
    r.referred_by_user_id,
    coalesce(nullif(trim(ru.display_name), ''), 'Unnamed'),
    ru.wallet_address,
    count(*),
    count(*) FILTER (WHERE r.is_verified IS TRUE AND a.user_id IS NOT NULL),
    count(*) FILTER (WHERE r.verified_on_onward IS TRUE),
    coalesce(max(pts.points), 0)
  FROM refs r
  JOIN public.users ru ON ru.id = r.referred_by_user_id
  LEFT JOIN active a ON a.user_id = r.id
  LEFT JOIN pts ON pts.user_id = r.referred_by_user_id
  GROUP BY r.referred_by_user_id, ru.display_name, ru.wallet_address
  ORDER BY 5 DESC, 4 DESC;
$$;

CREATE OR REPLACE FUNCTION public.admin_season_overview(
  p_start timestamptz DEFAULT NULL,
  p_end   timestamptz DEFAULT NULL
)
RETURNS TABLE (
  new_users          bigint,
  new_verified       bigint,
  new_onward_verified bigint,
  rounds_played      bigint,
  players            bigint,
  lessons_completed  bigint,
  learners           bigint,
  points_earned      bigint,
  transactions       bigint,
  gd_transfers       bigint,
  gd_volume          numeric
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH pc AS (
    SELECT unnest(public.analytics_project_contracts()) AS address
  ),
  joined AS (
    SELECT
      count(*) AS n,
      count(*) FILTER (WHERE coalesce(is_verified, false)) AS v,
      count(*) FILTER (WHERE public.is_onward_verified(wallet_address, is_verified, created_at)) AS ov
    FROM public.users
    WHERE (p_start IS NULL OR created_at >= p_start)
      AND (p_end IS NULL OR created_at < p_end)
  ),
  rounds AS (
    SELECT count(*) AS n, count(DISTINCT user_id) AS players
    FROM public.game_sessions
    WHERE status = 'submitted'
      AND (p_start IS NULL OR started_at >= p_start)
      AND (p_end IS NULL OR started_at < p_end)
  ),
  lessons AS (
    SELECT user_id FROM public.learn_completions
     WHERE (p_start IS NULL OR completed_at >= p_start)
       AND (p_end IS NULL OR completed_at < p_end)
    UNION ALL
    SELECT user_id FROM public.section_completions
     WHERE source = 'live'
       AND (p_start IS NULL OR completed_at >= p_start)
       AND (p_end IS NULL OR completed_at < p_end)
  ),
  points AS (
    SELECT coalesce(sum(delta) FILTER (WHERE delta > 0), 0)::bigint AS earned
    FROM public.point_transactions
    WHERE (p_start IS NULL OR created_at >= p_start)
      AND (p_end IS NULL OR created_at < p_end)
  ),
  txs AS (
    SELECT count(*) AS n
    FROM public.chain_txs t
    WHERE (t.to_address IN (SELECT address FROM pc) OR t.from_address IN (SELECT address FROM pc))
      AND (p_start IS NULL OR t.block_time >= p_start)
      AND (p_end IS NULL OR t.block_time < p_end)
  ),
  gd AS (
    SELECT count(*) AS n, coalesce(sum(g.value), 0) / 1e18 AS volume
    FROM public.chain_gd_transfers g
    WHERE (g.to_address IN (SELECT address FROM pc) OR g.from_address IN (SELECT address FROM pc))
      AND (p_start IS NULL OR g.block_time >= p_start)
      AND (p_end IS NULL OR g.block_time < p_end)
  )
  SELECT
    joined.n, joined.v, joined.ov,
    rounds.n, rounds.players,
    (SELECT count(*) FROM lessons),
    (SELECT count(DISTINCT user_id) FROM lessons),
    points.earned,
    txs.n, gd.n, gd.volume
  FROM joined, rounds, points, txs, gd;
$$;

-- Partner dashboards: "Verified on Onward" vs "Verified" now follows the rule.
CREATE OR REPLACE FUNCTION public.partner_referrals(p_partner uuid)
RETURNS TABLE (
  user_id             uuid,
  display_name        text,
  wallet_address      text,
  joined_at           timestamptz,
  last_active_at      timestamptz,
  is_verified         boolean,
  verified_on_onward  boolean,
  onward_verified_at  timestamptz,
  goodid_verified_at  timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    u.id,
    u.display_name,
    u.wallet_address,
    u.created_at,
    u.last_active_at,
    coalesce(u.is_verified, false),
    public.is_onward_verified(u.wallet_address, u.is_verified, u.created_at),
    u.onward_verified_at,
    public.goodid_first_verified_at(u.wallet_address)
  FROM public.users u
  WHERE u.referred_by_user_id = p_partner
  ORDER BY u.created_at DESC;
$$;

REVOKE ALL ON FUNCTION public.goodid_first_verified_at(text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.is_onward_verified(text, boolean, timestamptz) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_partner_overview(timestamptz, timestamptz) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_referrer_overview(timestamptz, timestamptz) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_season_overview(timestamptz, timestamptz) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.partner_referrals(uuid) FROM public, anon, authenticated;