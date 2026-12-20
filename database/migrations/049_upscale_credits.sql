-- Standalone Image Upscaler wallet. Claw balances and fulfillment stay separate.
BEGIN;

CREATE TABLE public.upscale_credit_balances (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0)
);

ALTER TABLE public.projects ADD COLUMN upscale_resolution text CHECK (upscale_resolution IN ('2K', '4K'));
ALTER TABLE public.projects ADD COLUMN upscale_output_width integer;
ALTER TABLE public.projects ADD COLUMN upscale_output_height integer;

CREATE TABLE public.upscale_credit_reservations (
  project_id uuid PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  credits integer NOT NULL CHECK (credits IN (1, 2))
);

ALTER TABLE public.upscale_credit_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upscale_credit_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.upscale_credit_balances, public.upscale_credit_reservations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.upscale_credit_balances TO service_role;

CREATE FUNCTION public.claim_upscale_credits(
  target_user_id uuid, source_image_url text, request_key text, target_resolution text
)
RETURNS TABLE(status text, project_id uuid) LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  target_project uuid;
  available integer;
  charge integer;
BEGIN
  charge := CASE target_resolution WHEN '2K' THEN 1 WHEN '4K' THEN 2 END;
  IF charge IS NULL OR request_key IS NULL OR length(trim(request_key)) NOT BETWEEN 1 AND 120 THEN
    RAISE EXCEPTION 'Invalid upscale request';
  END IF;

  SELECT balance INTO available FROM public.upscale_credit_balances WHERE user_id = target_user_id FOR UPDATE;
  SELECT id INTO target_project FROM public.projects
    WHERE user_id = target_user_id AND trace_type = 'upscale' AND client_request_id = request_key;
  IF FOUND THEN
    RETURN QUERY SELECT 'already_claimed'::text, target_project;
    RETURN;
  END IF;
  IF COALESCE(available, 0) < charge THEN
    RETURN QUERY SELECT 'insufficient_credits'::text, NULL::uuid;
    RETURN;
  END IF;

  INSERT INTO public.projects (user_id, name, trace_type, original_image_url, credit_deducted, refunded, client_request_id, upscale_resolution)
    VALUES (target_user_id, 'Image Upscale', 'upscale', source_image_url, false, false, request_key, target_resolution)
    RETURNING id INTO target_project;
  INSERT INTO public.upscale_credit_reservations (project_id, user_id, credits) VALUES (target_project, target_user_id, charge);
  UPDATE public.upscale_credit_balances SET balance = balance - charge WHERE user_id = target_user_id;
  RETURN QUERY SELECT 'claimed'::text, target_project;
END;
$$;

CREATE FUNCTION public.refund_upscale_credits(
  target_user_id uuid, target_project_id uuid, output_width integer DEFAULT NULL, output_height integer DEFAULT NULL
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  refund_amount integer;
BEGIN
  SELECT credits INTO refund_amount FROM public.upscale_credit_reservations
    WHERE project_id = target_project_id AND user_id = target_user_id;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.projects SET refunded = true, failed_at = now(), failed_step = 'upscale', generated_image_url = 'REFUNDED',
    upscale_output_width = output_width, upscale_output_height = output_height
    WHERE id = target_project_id AND user_id = target_user_id AND trace_type = 'upscale'
      AND refunded = false AND generated_image_url IS NULL;
  IF NOT FOUND THEN RETURN false; END IF;

  UPDATE public.upscale_credit_balances SET balance = balance + refund_amount WHERE user_id = target_user_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Upscale wallet missing'; END IF;
  RETURN true;
END;
$$;

CREATE FUNCTION public.grant_paymongo_upscale_credits(
  payment_row_id uuid, provider_payment_id text, provider_intent_id text, paid_amount integer, paid_currency text
)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  payment public.paymongo_payments%ROWTYPE;
BEGIN
  SELECT * INTO payment FROM public.paymongo_payments WHERE id = payment_row_id FOR UPDATE;
  IF NOT FOUND OR payment.plan <> 'upscalepilot' OR payment.credits <> 10 OR payment.amount <> 8900
    OR payment.currency <> 'PHP' OR paid_amount IS DISTINCT FROM payment.amount OR paid_currency IS DISTINCT FROM payment.currency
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

REVOKE EXECUTE ON FUNCTION public.claim_upscale_credits(uuid,text,text,text),
  public.refund_upscale_credits(uuid,uuid,integer,integer),
  public.grant_paymongo_upscale_credits(uuid,text,text,integer,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_upscale_credits(uuid,text,text,text),
  public.refund_upscale_credits(uuid,uuid,integer,integer),
  public.grant_paymongo_upscale_credits(uuid,text,text,integer,text) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
