-- Emergency safe stop, not a restoration of old permissive access rules.
-- Run only after coordinating an outage window. Business data/columns remain.
-- Stripe notifications fail/retry until the payment function is re-enabled.
BEGIN;
REVOKE EXECUTE ON FUNCTION public.security_update_member_role(uuid,text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.security_rotate_invite_code(uuid,text) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.security_apply_invoice_payment(text,text,uuid,bigint,text,timestamptz) FROM service_role;
COMMIT;
NOTIFY pgrst,'reload schema';
-- Recovery: correct the application, then reapply access migration followed by
-- invoice-payment migration. Do not reinstate table-wide profile UPDATE or
-- unrestricted company/asset policies, and do not delete payment_date values.
