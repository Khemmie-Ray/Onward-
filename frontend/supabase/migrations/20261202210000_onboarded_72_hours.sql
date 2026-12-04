
CREATE OR REPLACE FUNCTION public.analytics_onboarded_users(p_start date)
RETURNS TABLE (
  cohort_date      date,
  onboarded_users  bigint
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
  project_interactions AS (
    SELECT t.block_time,
           CASE WHEN t.to_address IN (SELECT address FROM pc) THEN t.from_address
                WHEN t.from_address IN (SELECT address FROM pc) THEN t.to_address
           END AS user_address
    FROM public.chain_txs t, season s
    WHERE (t.to_address IN (SELECT address FROM pc)
           OR t.from_address IN (SELECT address FROM pc))
      AND t.block_time >= s.start_at
      AND t.success
    UNION ALL
    SELECT g.block_time,
           CASE WHEN g.to_address IN (SELECT address FROM pc) THEN g.from_address
                WHEN g.from_address IN (SELECT address FROM pc) THEN g.to_address
           END AS user_address
    FROM public.chain_gd_transfers g, season s
    WHERE (g.to_address IN (SELECT address FROM pc)
           OR g.from_address IN (SELECT address FROM pc))
      AND g.block_time >= s.start_at
  ),
  whitelist AS (
    SELECT w.address AS user_address,
           w.block_time AS whitelist_time,
           (w.block_time AT TIME ZONE 'UTC')::date AS whitelist_date
    FROM public.chain_whitelist_events w, season s
    WHERE w.block_time >= s.start_at
  ),
  onboarded AS (
    SELECT DISTINCT w.user_address, w.whitelist_date AS cohort_date
    FROM whitelist w
    JOIN project_interactions i
      ON i.user_address = w.user_address
     AND i.block_time >= w.whitelist_time
     AND i.block_time <= w.whitelist_time + interval '72 hours'
    WHERE i.user_address IS NOT NULL
  ),
  all_dates AS (
    SELECT d::date AS cohort_date
    FROM generate_series(p_start, (now() AT TIME ZONE 'UTC')::date, interval '1 day') AS d
  )
  SELECT * FROM (
    SELECT NULL::date, count(DISTINCT user_address)::bigint FROM onboarded
    UNION ALL
    SELECT ad.cohort_date, coalesce(o.onboarded_users, 0)::bigint
    FROM all_dates ad
    LEFT JOIN (
      SELECT cohort_date, count(DISTINCT user_address) AS onboarded_users
      FROM onboarded
      GROUP BY cohort_date
    ) o ON ad.cohort_date = o.cohort_date
  ) r
  ORDER BY 1 DESC NULLS FIRST;
$$;