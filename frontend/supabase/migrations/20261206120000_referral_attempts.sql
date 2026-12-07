-- Referral reliability and transparency.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS referred_at timestamptz;

CREATE TABLE IF NOT EXISTS public.referral_attempts (
  id           bigserial PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  code         text,
  referrer_id  uuid REFERENCES public.users(id) ON DELETE SET NULL,
  source       text NOT NULL,
  outcome      text NOT NULL,
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT referral_attempts_source_check
    CHECK (source IN ('signup', 'claim', 'admin')),
  CONSTRAINT referral_attempts_outcome_check
    CHECK (outcome IN ('attributed', 'unknown_code', 'self', 'already_referred',
                       'not_eligible', 'error'))
);

CREATE INDEX IF NOT EXISTS referral_attempts_user_idx ON public.referral_attempts (user_id);
CREATE INDEX IF NOT EXISTS referral_attempts_referrer_idx ON public.referral_attempts (referrer_id);
CREATE INDEX IF NOT EXISTS referral_attempts_created_idx ON public.referral_attempts (created_at DESC);

-- Written by the server (service role) only.
ALTER TABLE public.referral_attempts ENABLE ROW LEVEL SECURITY;

-- Admin fix for a missed referral, run in the SQL editor:
--   SELECT public.admin_attribute_referral('0xNewUser…', '0xReferrer…', 'Named by partner, joined via WhatsApp link');
-- Refuses if the person already has a referrer, is the referrer, or IS the
-- referrer's own referrer. Returns the outcome; every call is logged.
CREATE OR REPLACE FUNCTION public.admin_attribute_referral(
  p_user_wallet     text,
  p_referrer_wallet text,
  p_note            text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user     public.users%ROWTYPE;
  v_referrer public.users%ROWTYPE;
  v_outcome  text;
BEGIN
  IF coalesce(trim(p_note), '') = '' THEN
    RAISE EXCEPTION 'Add a note saying why this referral is being fixed';
  END IF;

  SELECT * INTO v_user FROM public.users
   WHERE lower(regexp_replace(wallet_address, '^.*:', '')) = lower(trim(p_user_wallet));
  IF NOT FOUND THEN RAISE EXCEPTION 'No Onward account uses wallet %', p_user_wallet; END IF;

  SELECT * INTO v_referrer FROM public.users
   WHERE lower(regexp_replace(wallet_address, '^.*:', '')) = lower(trim(p_referrer_wallet));
  IF NOT FOUND THEN RAISE EXCEPTION 'No Onward account uses wallet %', p_referrer_wallet; END IF;

  IF v_user.id = v_referrer.id THEN
    v_outcome := 'self';
  ELSIF v_user.referred_by_user_id IS NOT NULL THEN
    v_outcome := 'already_referred';
  ELSIF v_referrer.referred_by_user_id = v_user.id THEN
    v_outcome := 'not_eligible';
  ELSE
    UPDATE public.users
       SET referred_by_user_id = v_referrer.id, referred_at = now()
     WHERE id = v_user.id AND referred_by_user_id IS NULL;
    v_outcome := 'attributed';
  END IF;

  INSERT INTO public.referral_attempts (user_id, code, referrer_id, source, outcome, note)
  VALUES (v_user.id, v_referrer.referral_code, v_referrer.id, 'admin', v_outcome, trim(p_note));

  RETURN v_outcome;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_attribute_referral(text, text, text) FROM public, anon, authenticated;