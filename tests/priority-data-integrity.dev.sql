-- DEVELOPMENT ONLY: toriai-dev-morikawa (mjmoveyepjyfikexqwrl).
-- Run manually after the 20261217 migration. Never include in production rollout.
-- Uses fictional seed data; all writes are rolled back. No RLS/policy changes.
begin;
do $$
declare company uuid; test_user uuid; users_count integer;
begin
    select c.id into company from public.companies c
    join public.customers u on u.company_id=c.id
    where u.id='33863616-45db-4d0b-9f44-4978af80afb6'
      and u.company_name='QA-DEEP-VALID-CUSTOMER'
      and c.name='【開発専用】Toriai テスト商店';
    if company is null then raise exception 'Development fixture not found; stop'; end if;
    select count(*),min(id::text)::uuid into users_count,test_user
    from public.profiles where company_id=company;
    if users_count<>1 then raise exception 'Expected one development test user; stop'; end if;
    perform set_config('request.jwt.claim.sub',test_user::text,true);
    perform set_config('request.jwt.claims',json_build_object('sub',test_user,'role','authenticated')::text,true);
end $$;
set local role authenticated;
do $$
declare saved uuid; total numeric; lines integer; source text; confidence numeric;
begin
    saved:=public.save_ai_order_with_lines(
        jsonb_build_object('order_number','QA-FIX-AI-ROLLBACK-20261217',
            'customer_id','33863616-45db-4d0b-9f44-4978af80afb6',
            'order_date','2026-12-17','ai_confidence',95),
        '[{"product_id":"fbecab5c-e9a3-41f0-9162-e251dccc7c98","product_name":"テストノート","quantity":2,"unit_price":500,"tax_rate":10,"unit":"冊"},
          {"product_id":"e6c21cd0-fcef-4a24-a57b-f50055597f36","product_name":"テスト茶葉","quantity":1,"unit_price":1000,"tax_rate":8,"unit":"袋"}]'::jsonb);
    select total_amount,source_type,ai_confidence into total,source,confidence
    from public.orders where id=saved;
    select count(*) into lines from public.order_lines where order_id=saved;
    if total is distinct from 2180 or lines<>2 or source is distinct from 'AI自動解析' or confidence is distinct from 95
    then raise exception 'AI header/lines/total verification failed'; end if;
    if not exists(select 1 from public.order_lines where order_id=saved and unit='冊' and quantity=2)
       or not exists(select 1 from public.order_lines where order_id=saved and unit='袋' and quantity=1)
    then raise exception 'AI line unit verification failed'; end if;
end $$;
rollback;
select 'PASS: authenticated AI save; 2 lines, units, 2180 JPY, confidence; all writes rolled back' as result;
