-- Atomic invoice settlement. Private to the trusted payment-notification backend.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS payment_date date;
CREATE OR REPLACE FUNCTION public.security_apply_invoice_payment(
 p_session text,p_account text,p_invoice uuid,p_amount bigint,p_currency text,p_paid_at timestamptz)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE link public.invoice_payment_links; inv public.invoices;
BEGIN
 IF nullif(p_session,'') IS NULL OR nullif(p_account,'') IS NULL OR p_invoice IS NULL
   OR p_amount IS NULL OR p_amount<=0 OR p_currency IS DISTINCT FROM 'jpy' OR p_paid_at IS NULL
   OR p_paid_at>now()+interval '5 minutes' THEN
   RAISE EXCEPTION '決済通知の内容を確認できません' USING ERRCODE='22023'; END IF;
 SELECT * INTO link FROM public.invoice_payment_links
 WHERE provider='stripe' AND provider_payment_id=p_session AND provider_account_id=p_account FOR UPDATE;
 IF link.id IS NULL THEN RAISE EXCEPTION '決済リンクへの関連付けを待機中です' USING ERRCODE='P0002'; END IF;
 IF link.invoice_id IS DISTINCT FROM p_invoice OR link.amount IS DISTINCT FROM p_amount
   OR lower(link.currency) IS DISTINCT FROM p_currency THEN
   RAISE EXCEPTION '決済リンクと通知が一致しません' USING ERRCODE='22023'; END IF;
 SELECT * INTO inv FROM public.invoices WHERE id=link.invoice_id AND company_id=link.company_id FOR UPDATE;
 IF inv.id IS NULL OR inv.total_amount IS DISTINCT FROM p_amount::numeric
   OR inv.status IN ('キャンセル','取消') THEN
   RAISE EXCEPTION '請求書と決済が一致しません' USING ERRCODE='22023'; END IF;
 IF inv.status='入金済' THEN
   IF link.status='paid' THEN RETURN 'already_applied'; END IF;
   RAISE EXCEPTION '請求書はすでに入金済です。確認が必要です' USING ERRCODE='23505';
 END IF;
 UPDATE public.invoices SET status='入金済',payment_date=(p_paid_at AT TIME ZONE 'Asia/Tokyo')::date
 WHERE id=inv.id AND company_id=link.company_id;
 UPDATE public.invoice_payment_links SET status='paid',paid_at=p_paid_at,updated_at=now() WHERE id=link.id;
 RETURN 'applied';
END $$;
REVOKE ALL ON FUNCTION public.security_apply_invoice_payment(text,text,uuid,bigint,text,timestamptz)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.security_apply_invoice_payment(text,text,uuid,bigint,text,timestamptz) TO service_role;
COMMIT;
NOTIFY pgrst,'reload schema';
