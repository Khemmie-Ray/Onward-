
CREATE TABLE IF NOT EXISTS public.partners (
  user_id      uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  label        text,
  active       boolean NOT NULL DEFAULT true,
  added_at     timestamptz NOT NULL DEFAULT now(),
  share_token  text
);

ALTER TABLE public.partners ADD COLUMN IF NOT EXISTS share_token text;

-- 32 random hex characters (122 random bits), so links can't be guessed.
CREATE OR REPLACE FUNCTION public.new_partner_token()
RETURNS text
LANGUAGE sql
VOLATILE
AS $$
  SELECT replace(gen_random_uuid()::text, '-', '');
$$;

UPDATE public.partners SET share_token = public.new_partner_token()
WHERE share_token IS NULL;

ALTER TABLE public.partners ALTER COLUMN share_token SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS partners_share_token_key
  ON public.partners (share_token);

ALTER TABLE public.partners ENABLE ROW LEVEL SECURITY;

-- Add (or re-activate) a partner by wallet address. Returns their share
-- token; their link is https://onwardlearn.app/partners/<token>.
DROP FUNCTION IF EXISTS public.add_partner(text, text);
CREATE FUNCTION public.add_partner(p_wallet text, p_label text DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user  uuid;
  v_token text;
BEGIN
  SELECT id INTO v_user
  FROM public.users
  WHERE lower(wallet_address) = lower(trim(p_wallet));

  IF v_user IS NULL THEN
    RAISE EXCEPTION 'No Onward account uses wallet %', p_wallet;
  END IF;

  INSERT INTO public.partners (user_id, label, active, share_token)
  VALUES (v_user, p_label, true, public.new_partner_token())
  ON CONFLICT (user_id) DO UPDATE
    SET active = true,
        label = coalesce(EXCLUDED.label, public.partners.label)
  RETURNING share_token INTO v_token;

  RETURN v_token;
END;
$$;

-- Turn a partner's link off without deleting anything. add_partner turns it
-- back on with the same link.
CREATE OR REPLACE FUNCTION public.remove_partner(p_wallet text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.partners p
  SET active = false
  FROM public.users u
  WHERE u.id = p.user_id
    AND lower(u.wallet_address) = lower(trim(p_wallet));
$$;

-- Give a partner a new link and kill the old one (if a link was leaked).
CREATE OR REPLACE FUNCTION public.rotate_partner_link(p_wallet text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token text;
BEGIN
  UPDATE public.partners p
  SET share_token = public.new_partner_token()
  FROM public.users u
  WHERE u.id = p.user_id
    AND lower(u.wallet_address) = lower(trim(p_wallet))
  RETURNING p.share_token INTO v_token;

  IF v_token IS NULL THEN
    RAISE EXCEPTION 'Wallet % is not a partner', p_wallet;
  END IF;
  RETURN v_token;
END;
$$;

-- The people one partner referred. goodid_verified_at is the first GoodID
-- verification on Celo, from the on-chain analytics tables, so it is known
-- even for people who verified before joining Onward.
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
    coalesce(u.verified_on_onward, false),
    u.onward_verified_at,
    (SELECT min(w.block_time)
       FROM public.chain_whitelist_events w
      WHERE w.address = lower(u.wallet_address))
  FROM public.users u
  WHERE u.referred_by_user_id = p_partner
  ORDER BY u.created_at DESC;
$$;

REVOKE ALL ON FUNCTION public.new_partner_token() FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.add_partner(text, text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.remove_partner(text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.rotate_partner_link(text) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.partner_referrals(uuid) FROM public, anon, authenticated;