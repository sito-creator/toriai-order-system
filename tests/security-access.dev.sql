-- DEVELOPMENT ONLY. No business row is changed. Run after both security migrations.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000099',true),
       set_config('request.jwt.claims','{"sub":"00000000-0000-4000-8000-000000000099","role":"authenticated"}',true);
DO $$ BEGIN
 BEGIN
  UPDATE public.profiles SET is_system_admin=true WHERE id='00000000-0000-4000-8000-000000000099';
  RAISE EXCEPTION 'FAIL: authority column update was not denied';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM invite_code FROM public.companies;
  RAISE EXCEPTION 'FAIL: invitation secret SELECT was not denied';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.security_get_invite_codes('00000000-0000-4000-8000-000000000099');
  RAISE EXCEPTION 'FAIL: unscoped invitation-code access was not denied';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM public.security_apply_invoice_payment('cs_fake_security_test','acct_fake_security_test','00000000-0000-4000-8000-000000000099',100,'jpy',now());
  RAISE EXCEPTION 'FAIL: authenticated settlement execution was not denied';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM public.companies)<>0 THEN RAISE EXCEPTION 'FAIL: unassigned actor can see companies'; END IF;
END $$;
ROLLBACK;
SELECT jsonb_build_object(
 'rollback_denial_checks','PASS',
 'protected_profile_updates_denied',(SELECT bool_and(NOT has_column_privilege('authenticated','public.profiles',column_name,'UPDATE')) FROM information_schema.columns WHERE table_schema='public' AND table_name='profiles' AND column_name IN ('company_id','role','is_system_admin','is_franchise_admin','id','email')),
 'display_name_update_allowed',has_column_privilege('authenticated','public.profiles','display_name','UPDATE'),
 'invite_code_select_denied',NOT has_column_privilege('authenticated','public.companies','invite_code','SELECT'),
 'storage_restrictive_write_guards',(SELECT count(*) FROM pg_policies WHERE schemaname='storage' AND policyname LIKE 'security_company_assets_%' AND permissive='RESTRICTIVE'),
 'contract_policies',(SELECT count(*) FROM pg_policies WHERE schemaname='public' AND tablename IN ('bank_accounts','tax_rates','company_invitations') AND policyname LIKE 'security_contract_%' AND permissive='RESTRICTIVE'),
 'settlement_authenticated_denied',NOT has_function_privilege('authenticated','public.security_apply_invoice_payment(text,text,uuid,bigint,text,timestamptz)','EXECUTE'),
 'settlement_anon_denied',NOT has_function_privilege('anon','public.security_apply_invoice_payment(text,text,uuid,bigint,text,timestamptz)','EXECUTE'),
 'settlement_service_allowed',has_function_privilege('service_role','public.security_apply_invoice_payment(text,text,uuid,bigint,text,timestamptz)','EXECUTE')
) AS security_verification;
