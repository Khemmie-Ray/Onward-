-- Refunds of failed or expired claims. claim_redemption only accepts negative
-- amounts, so refunds need their own positive source.
ALTER TYPE public.point_source ADD VALUE IF NOT EXISTS 'claim_refund';