-- Рішення власника 24.12.2026: оплачену проведену накладну може скасувати власник на касі;
-- оплата лишається на скасованій накладній і стає авансом постачальника. Дані не змінюються.

-- 1. Нове джерело оплати: «аванс постачальника».
ALTER TABLE public.supplier_payments DROP CONSTRAINT IF EXISTS supplier_payments_fund_source_check;
ALTER TABLE public.supplier_payments ADD CONSTRAINT supplier_payments_fund_source_check
  CHECK (fund_source IN ('cashbox', 'owner_funds', 'bank_account', 'business_card', 'supplier_advance'));

-- 2. Заборона скасовувати оплачену накладну лишається для всіх, крім копії вже виконаного на касі скасування
--    (app.sync_mode ставить лише сервер усередині своєї транзакції).
CREATE OR REPLACE FUNCTION public.prevent_paid_invoice_cancellation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $paid_invoice_guard$
BEGIN
  IF NEW.status = 'cancelled'
     AND OLD.status IS DISTINCT FROM 'cancelled'
     AND COALESCE(OLD.paid_amount, 0) > 0
     AND NOT (OLD.status = 'posted' AND OLD.supplier_id IS NOT NULL
       AND COALESCE(current_setting('app.sync_mode', true), '') = 'true') THEN
    RAISE EXCEPTION 'PAID_INVOICE_CANNOT_BE_CANCELLED';
  END IF;
  RETURN NEW;
END;
$paid_invoice_guard$;
