-- DEVELOPMENT ONLY: mjmoveyepjyfikexqwrl / toriai-dev-morikawa.
-- All test records and changes to existing defaults are rolled back.
begin;
do $$
declare company uuid; test_user uuid; users_count integer;
begin
    select c.id into company from public.companies c join public.customers u on u.company_id=c.id
    where u.id='33863616-45db-4d0b-9f44-4978af80afb6' and c.name='【開発専用】Toriai テスト商店';
    if company is null then raise exception 'Development fixture not found; stop'; end if;
    select count(*),min(id::text)::uuid into users_count,test_user from public.profiles where company_id=company;
    if users_count<>1 then raise exception 'Expected one development test user; stop'; end if;
    perform set_config('request.jwt.claim.sub',test_user::text,true);
    perform set_config('request.jwt.claims',json_build_object('sub',test_user,'role','authenticated')::text,true);
end $$;
set local role authenticated;
do $$
declare original uuid; replacement uuid; rejected boolean;
begin
    original:=public.save_default_setting('tax','{"name":"QA-DEFAULT-OLD","rate":5.5,"is_default":true}'::jsonb);
    rejected:=false;
    begin perform public.save_default_setting('tax','{"name":"QA-DEFAULT-BAD","rate":"invalid","is_default":true}'::jsonb);
    exception when others then rejected:=true; end;
    if not rejected or not exists(select 1 from public.tax_rates where id=original and is_default)
    then raise exception 'Tax default was not preserved'; end if;
    replacement:=public.save_default_setting('tax','{"name":"QA-DEFAULT-NEW","rate":10,"is_default":true}'::jsonb);
    if (select count(*) from public.tax_rates where company_id=public.get_my_company_id() and is_default)<>1
      or not exists(select 1 from public.tax_rates where id=replacement and is_default)
    then raise exception 'Tax default switch failed'; end if;
    original:=public.save_default_setting('bank','{"bank_name":"QA架空銀行OLD","branch_name":"架空支店","account_type":"普通","account_number":"0000000","account_name":"架空テスト","is_default":true}'::jsonb);
    rejected:=false;
    begin perform public.save_default_setting('bank','{"bank_name":"","branch_name":"架空支店","account_type":"普通","account_number":"0000000","account_name":"架空テスト","is_default":true}'::jsonb);
    exception when others then rejected:=true; end;
    if not rejected or not exists(select 1 from public.bank_accounts where id=original and is_default)
    then raise exception 'Bank default was not preserved'; end if;
end $$;
rollback;
select 'PASS: tax/bank defaults preserved on failure; tax switch succeeds; all changes rolled back' as result;
