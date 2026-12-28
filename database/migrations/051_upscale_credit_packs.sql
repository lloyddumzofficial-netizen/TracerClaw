BEGIN;

CREATE OR REPLACE FUNCTION public.grant_paymongo_upscale_credits(
  payment_row_id uuid, provider_payment_id text, provider_intent_id text, paid_amount integer, paid_currency text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  payment public.paymongo_payments%ROWTYPE;
BEGIN
  SELECT * INTO payment FROM public.paymongo_payments WHERE id = payment_row_id FOR UPDATE;
  IF NOT FOUND OR NOT (
    (payment.plan = 'upscalepilot' AND payment.credits = 10 AND payment.amount = 8900) OR
    (payment.plan = 'upscaleplus' AND payment.credits = 25 AND payment.amount = 21900) OR
    (payment.plan = 'upscalepro' AND payment.credits = 50 AND payment.amount = 42900)
  ) OR payment.currency <> 'PHP' OR paid_amount IS DISTINCT FROM payment.amount OR paid_currency IS DISTINCT FROM payment.currency
    OR provider_payment_id IS NULL OR provider_intent_id IS NULL
    OR provider_intent_id IS DISTINCT FROM payment.paymongo_payment_intent_id THEN
    RAISE EXCEPTION 'Upscale payment does not match the order';
  END IF;
  IF payment.credited_at IS NOT NULL OR payment.status = 'paid' THEN RETURN false; END IF;

  UPDATE public.paymongo_payments SET status = 'paid', paymongo_payment_id = provider_payment_id, credited_at = now()
    WHERE id = payment.id;
  INSERT INTO public.upscale_credit_balances (user_id, balance) VALUES (payment.user_id, payment.credits)
    ON CONFLICT (user_id) DO UPDATE SET balance = upscale_credit_balances.balance + EXCLUDED.balance;
  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION public.grant_dodo_upscale_credits(
  payment_row_id uuid, provider_payment_id text, provider_checkout_session_id text, paid_amount integer, paid_currency text
)
RETURNS TABLE(granted boolean, granted_credits integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  payment public.dodo_payments%ROWTYPE;
BEGIN
  SELECT * INTO payment FROM public.dodo_payments WHERE id = payment_row_id FOR UPDATE;
  IF NOT FOUND OR NOT (
    (payment.plan = 'upscalepilot' AND payment.credits = 10 AND payment.amount = 249) OR
    (payment.plan = 'upscaleplus' AND payment.credits = 25 AND payment.amount = 549) OR
    (payment.plan = 'upscalepro' AND payment.credits = 50 AND payment.amount = 1049)
  ) OR payment.currency <> 'USD' OR payment.catalog_version IS DISTINCT FROM 'upscale_v1'
    OR payment.provider_product_id IS NULL OR provider_payment_id IS NULL
    OR provider_checkout_session_id IS NULL OR paid_amount IS NULL OR paid_amount <= 0
    OR paid_currency IS NULL OR upper(paid_currency) !~ '^[A-Z]{3}$'
    OR (upper(paid_currency) = 'USD' AND paid_amount <> payment.amount)
    OR (payment.dodo_checkout_session_id IS NOT NULL AND payment.dodo_checkout_session_id <> provider_checkout_session_id)
    OR (payment.dodo_payment_id IS NOT NULL AND payment.dodo_payment_id <> provider_payment_id) THEN
    RAISE EXCEPTION 'Dodo Upscale payment does not match the order';
  END IF;
  IF payment.credited_at IS NOT NULL OR payment.status = 'paid' THEN
    RETURN QUERY SELECT false, payment.credits;
    RETURN;
  END IF;

  UPDATE public.dodo_payments SET status = 'paid', dodo_payment_id = provider_payment_id,
    dodo_checkout_session_id = provider_checkout_session_id, paid_amount = grant_dodo_upscale_credits.paid_amount,
    paid_currency = upper(grant_dodo_upscale_credits.paid_currency), credited_at = now()
    WHERE id = payment.id;
  INSERT INTO public.upscale_credit_balances (user_id, balance) VALUES (payment.user_id, payment.credits)
    ON CONFLICT (user_id) DO UPDATE SET balance = upscale_credit_balances.balance + EXCLUDED.balance;
  RETURN QUERY SELECT true, payment.credits;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.grant_dodo_upscale_credits(uuid,text,text,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grant_dodo_upscale_credits(uuid,text,text,integer,text) TO service_role;

CREATE OR REPLACE FUNCTION public.upscale_credit_catalog_ready()
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$ SELECT true $$;
REVOKE EXECUTE ON FUNCTION public.upscale_credit_catalog_ready() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.upscale_credit_catalog_ready() TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
