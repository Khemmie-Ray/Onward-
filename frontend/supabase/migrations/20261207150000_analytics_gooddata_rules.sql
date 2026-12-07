
CREATE OR REPLACE FUNCTION public.analytics_is_user_wallet(p_address text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT p_address IS NOT NULL
     AND p_address <> ALL (public.analytics_project_contracts())
     AND NOT EXISTS (
       SELECT 1 FROM public.chain_addresses ca
       WHERE ca.address = p_address AND ca.is_contract IS TRUE
     );
$$;

-- GoodID verified now: a WhitelistedAdded event on Celo, or Onward's own
-- record. (Events don't show expiry, so this can slightly overcount.)
CREATE OR REPLACE FUNCTION public.analytics_is_verified_wallet(p_address text)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.chain_whitelist_events w WHERE w.address = p_address)
      OR EXISTS (
        SELECT 1 FROM public.users u
        WHERE lower(regexp_replace(u.wallet_address, '^.*:', '')) = p_address
          AND u.is_verified IS TRUE
      );
$$;


-- 1. Daily transactions, G$ transfers and volume. First row is the total.
CREATE OR REPLACE FUNCTION public.analytics_daily_transactions(p_start date)
RETURNS TABLE (
  block_date          date,
  direct_tx_count     bigint,
  gd_token_transfers  bigint,
  gd_volume           numeric,
  gd_net_flow         numeric
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH pc AS (
    SELECT unnest(public.analytics_project_contracts()) AS address
  ),
  season AS (
    SELECT (p_start::timestamp AT TIME ZONE 'UTC') AS start_at
  ),
  daily_txs AS (
    SELECT (t.block_time AT TIME ZONE 'UTC')::date AS block_date,
           count(*) AS direct_tx_count
    FROM public.chain_txs t, season s
    WHERE (t.to_address IN (SELECT address FROM pc)
           OR t.from_address IN (SELECT address FROM pc))
      AND t.block_time >= s.start_at
    GROUP BY 1
  ),
  -- Transfers between Onward's contracts and user wallets only.
  gd_transfers AS (
    SELECT (g.block_time AT TIME ZONE 'UTC')::date AS block_date,
           g.value / 1e18 AS gd_amount,
           CASE WHEN g.to_address IN (SELECT address FROM pc)
                THEN g.value / 1e18 ELSE 0 END AS inflow,
           CASE WHEN g.from_address IN (SELECT address FROM pc)
                THEN g.value / 1e18 ELSE 0 END AS outflow
    FROM public.chain_gd_transfers g, season s
    WHERE g.block_time >= s.start_at
      AND (
        (g.to_address IN (SELECT address FROM pc)
          AND public.analytics_is_user_wallet(g.from_address))
        OR
        (g.from_address IN (SELECT address FROM pc)
          AND public.analytics_is_user_wallet(g.to_address))
      )
  ),
  daily_gd AS (
    SELECT block_date,
           count(*) AS gd_token_transfers,
           sum(gd_amount) AS gd_volume,
           sum(inflow) - sum(outflow) AS gd_net_flow
    FROM gd_transfers
    GROUP BY block_date
  ),
  joined AS (
    SELECT coalesce(t.block_date, g.block_date) AS block_date,
           coalesce(t.direct_tx_count, 0) AS direct_tx_count,
           coalesce(g.gd_token_transfers, 0) AS gd_token_transfers,
           coalesce(g.gd_volume, 0) AS gd_volume,
           coalesce(g.gd_net_flow, 0) AS gd_net_flow
    FROM daily_txs t
    FULL OUTER JOIN daily_gd g ON t.block_date = g.block_date
  )
  SELECT * FROM (
    SELECT NULL::date,
           coalesce(sum(direct_tx_count), 0)::bigint,
           coalesce(sum(gd_token_transfers), 0)::bigint,
           coalesce(sum(gd_volume), 0),
           coalesce(sum(gd_net_flow), 0)
    FROM joined
    UNION ALL
    SELECT block_date, direct_tx_count, gd_token_transfers, gd_volume, gd_net_flow
    FROM joined
  ) r
  ORDER BY 1 DESC NULLS FIRST;
$$;


-- Wallets that sent a transaction to Onward's contracts, per UTC day.
-- Shared by the active and verified-active counts below.
CREATE OR REPLACE FUNCTION public.analytics_active_wallet_days(p_start date)
RETURNS TABLE (block_date date, wallet text)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT DISTINCT (t.block_time AT TIME ZONE 'UTC')::date, t.from_address
  FROM public.chain_txs t
  WHERE t.to_address = ANY (public.analytics_project_contracts())
    AND t.block_time >= (p_start::timestamp AT TIME ZONE 'UTC')
    AND public.analytics_is_user_wallet(t.from_address);
$$;


-- 2. Verified active users. First row: unique wallets over the whole range.
CREATE OR REPLACE FUNCTION public.analytics_whitelisted_users(p_start date)
RETURNS TABLE (
  block_date       date,
  dau_whitelisted  bigint
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH verified AS (
    SELECT a.block_date, a.wallet
    FROM public.analytics_active_wallet_days(p_start) a
    WHERE public.analytics_is_verified_wallet(a.wallet)
  )
  SELECT * FROM (
    SELECT NULL::date, count(DISTINCT wallet)::bigint FROM verified
    UNION ALL
    SELECT block_date, count(DISTINCT wallet)::bigint FROM verified GROUP BY block_date
  ) r
  ORDER BY 1 DESC NULLS FIRST;
$$;


-- 5. All active wallets, verified or not. First row: unique over the range.
CREATE OR REPLACE FUNCTION public.analytics_active_wallets(p_start date)
RETURNS TABLE (
  block_date      date,
  active_wallets  bigint
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH active AS (
    SELECT * FROM public.analytics_active_wallet_days(p_start)
  )
  SELECT * FROM (
    SELECT NULL::date, count(DISTINCT wallet)::bigint FROM active
    UNION ALL
    SELECT block_date, count(DISTINCT wallet)::bigint FROM active GROUP BY block_date
  ) r
  ORDER BY 1 DESC NULLS FIRST;
$$;


-- 3. Onboarded users: the wallet's first transaction with Onward came within
--    24 hours after a GoodID verification. Grouped by the day of that first
--    transaction. First row is the total.
CREATE OR REPLACE FUNCTION public.analytics_onboarded_users(p_start date)
RETURNS TABLE (
  cohort_date      date,
  onboarded_users  bigint
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH first_tx AS (
    SELECT t.from_address AS wallet, min(t.block_time) AS first_at
    FROM public.chain_txs t
    WHERE t.to_address = ANY (public.analytics_project_contracts())
    GROUP BY t.from_address
  ),
  onboarded AS (
    SELECT f.wallet, (f.first_at AT TIME ZONE 'UTC')::date AS cohort_date
    FROM first_tx f
    WHERE f.first_at >= (p_start::timestamp AT TIME ZONE 'UTC')
      AND public.analytics_is_user_wallet(f.wallet)
      AND EXISTS (
        SELECT 1 FROM public.chain_whitelist_events w
        WHERE w.address = f.wallet
          AND f.first_at > w.block_time
          AND f.first_at <= w.block_time + interval '24 hours'
      )
  ),
  all_dates AS (
    SELECT d::date AS cohort_date
    FROM generate_series(p_start, (now() AT TIME ZONE 'UTC')::date, interval '1 day') AS d
  )
  SELECT * FROM (
    SELECT NULL::date, count(DISTINCT wallet)::bigint FROM onboarded
    UNION ALL
    SELECT ad.cohort_date, coalesce(o.n, 0)::bigint
    FROM all_dates ad
    LEFT JOIN (
      SELECT cohort_date, count(DISTINCT wallet) AS n FROM onboarded GROUP BY cohort_date
    ) o ON ad.cohort_date = o.cohort_date
  ) r
  ORDER BY 1 DESC NULLS FIRST;
$$;

REVOKE ALL ON FUNCTION public.analytics_is_user_wallet(text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.analytics_is_verified_wallet(text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.analytics_active_wallet_days(date) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.analytics_active_wallets(date) FROM public, anon, authenticated;