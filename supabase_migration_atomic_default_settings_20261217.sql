-- A24: reset and save defaults in one transaction, preserving tenant RLS.
begin;
create or replace function public.save_default_setting(p_kind text,p_values jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
    company uuid:=public.get_my_company_id(); target uuid; result uuid;
    setting_table text; make_default boolean; expected integer; changed integer;
begin
    if auth.uid() is null or company is null then raise exception '所属会社を確認できません'; end if;
    if p_kind is null or p_kind not in ('tax','bank') or jsonb_typeof(p_values) is distinct from 'object'
    then raise exception '設定内容を確認してください'; end if;
    setting_table:=case p_kind when 'tax' then 'tax_rates' else 'bank_accounts' end;
    target:=nullif(p_values->>'id','')::uuid;
    make_default:=coalesce((p_values->>'is_default')::boolean,false);
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('toriai-default:'||p_kind||':'||company::text,0));
    if target is not null then
        execute format('select id from public.%I where id=$1 and company_id=$2 for update',setting_table)
        into result using target,company;
        if result is null then raise exception '設定が存在しないか権限がありません'; end if;
    else target:=gen_random_uuid(); end if;
    if make_default then
        execute format('select count(*) from public.%I where company_id=$1 and is_default',setting_table) into expected using company;
        execute format('update public.%I set is_default=false where company_id=$1 and is_default',setting_table) using company;
        get diagnostics changed=row_count;
        if changed<>expected then raise exception '既存デフォルトを更新する権限がありません'; end if;
    end if;
    if p_kind='tax' then
        if nullif(btrim(p_values->>'name'),'') is null or (p_values->>'rate')::numeric is null
          or (p_values->>'rate')::numeric<0 or (p_values->>'rate')::numeric>100
          or (p_values->>'rate')::numeric::text in ('NaN','Infinity','-Infinity') then raise exception '税率名と税率を確認してください'; end if;
        insert into public.tax_rates(id,company_id,name,rate,is_default)
        values(target,company,btrim(p_values->>'name'),(p_values->>'rate')::numeric,make_default)
        on conflict(id) do update set name=excluded.name,rate=excluded.rate,is_default=excluded.is_default
        where public.tax_rates.company_id=company returning id into result;
    else
        if nullif(btrim(p_values->>'bank_name'),'') is null or nullif(btrim(p_values->>'branch_name'),'') is null
          or nullif(btrim(p_values->>'account_number'),'') is null or nullif(btrim(p_values->>'account_name'),'') is null
          or p_values->>'account_type' is null or p_values->>'account_type' not in ('普通','当座','貯蓄')
        then raise exception '振込先口座の入力内容を確認してください'; end if;
        insert into public.bank_accounts(id,company_id,bank_name,branch_name,account_type,account_number,account_name,is_default)
        values(target,company,btrim(p_values->>'bank_name'),btrim(p_values->>'branch_name'),p_values->>'account_type',btrim(p_values->>'account_number'),btrim(p_values->>'account_name'),make_default)
        on conflict(id) do update set bank_name=excluded.bank_name,branch_name=excluded.branch_name,account_type=excluded.account_type,
          account_number=excluded.account_number,account_name=excluded.account_name,is_default=excluded.is_default
        where public.bank_accounts.company_id=company returning id into result;
    end if;
    if result is null then raise exception '設定を保存する権限がありません'; end if;
    return result;
end $$;
revoke all on function public.save_default_setting(text,jsonb) from public,anon;
grant execute on function public.save_default_setting(text,jsonb) to authenticated;
commit;
notify pgrst,'reload schema';
