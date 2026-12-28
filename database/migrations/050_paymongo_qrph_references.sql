-- Repair installations that have the older PayMongo checkout-session ledger.
BEGIN;

ALTER TABLE public.paymongo_payments
  ADD COLUMN IF NOT EXISTS paymongo_payment_intent_id text,
  ADD COLUMN IF NOT EXISTS paymongo_payment_method_id text;

CREATE UNIQUE INDEX IF NOT EXISTS paymongo_payments_payment_intent_unique
  ON public.paymongo_payments (paymongo_payment_intent_id)
  WHERE paymongo_payment_intent_id IS NOT NULL;

NOTIFY pgrst, 'reload schema';
COMMIT;
