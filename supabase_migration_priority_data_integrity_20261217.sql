-- A10, A19, A26. Apply after the existing 20261214 migrations.
-- SECURITY INVOKER preserves existing tenant RLS and mutation permissions.
begin;
create or replace function public.delete_business_documents(p_kind text, p_ids uuid[])
returns integer language plpgsql security invoker set search_path = '' as $$
declare
    company uuid := public.get_my_company_id();
    child_table text; child_key text; row_id uuid;
    expected integer := cardinality(p_ids); locked integer := 0; deleted integer;
begin
    if auth.uid() is null or company is null then raise exception '所属会社を確認できません'; end if;
    if p_kind is null or p_kind not in ('orders','quotes','invoices','purchases') then raise exception '削除対象が不正です'; end if;
    if expected is null or expected < 1 or expected > 500
       or exists(select 1 from unnest(p_ids) id where id is null)
       or expected <> (select count(distinct id) from unnest(p_ids) id)
    then raise exception '削除対象を確認してください'; end if;
    child_table := case p_kind when 'orders' then 'order_lines' when 'quotes' then 'quote_lines' when 'invoices' then 'invoice_lines' else 'purchase_lines' end;
    child_key := case p_kind when 'orders' then 'order_id' when 'quotes' then 'quote_id' when 'invoices' then 'invoice_id' else 'purchase_id' end;
    for row_id in execute format('select id from public.%I where id = any($1) and company_id = $2 order by id for update', p_kind) using p_ids, company loop
        locked := locked + 1;
    end loop;
    if locked <> expected then raise exception '対象が存在しないか権限がありません'; end if;
    if p_kind = 'orders' and exists(select 1 from public.orders where id = any(p_ids) and company_id = company and (pos_sale_id is not null or source_type = 'POS'))
    then raise exception 'POS連携受注はPOSレジから取消してください'; end if;
    execute format('delete from public.%I where %I = any($1) and company_id = $2', child_table, child_key) using p_ids, company;
    execute format('delete from public.%I where id = any($1) and company_id = $2', p_kind) using p_ids, company;
    get diagnostics deleted = row_count;
    -- RLS may turn a header DELETE into a no-op. Raise to roll back its line deletions.
    if deleted <> expected then raise exception '削除件数が一致しません'; end if;
    return deleted;
end $$;
revoke all on function public.delete_business_documents(text,uuid[]) from public, anon;
grant execute on function public.delete_business_documents(text,uuid[]) to authenticated;

alter table public.customers add column if not exists edit_version bigint not null default 0;
create or replace function public.bump_customer_edit_version() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin new.edit_version := old.edit_version + 1; return new; end $$;
drop trigger if exists customer_edit_version on public.customers;
create trigger customer_edit_version before update on public.customers
for each row execute function public.bump_customer_edit_version();
create or replace function public.update_customer_if_current(p_id uuid, p_version bigint, p_values jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare company uuid := public.get_my_company_id(); current_version bigint; result uuid;
begin
    if auth.uid() is null or company is null then raise exception '所属会社を確認できません'; end if;
    if p_version is null or p_version < 0 or nullif(btrim(p_values->>'company_name'),'') is null then raise exception '顧客情報を確認してください'; end if;
    select edit_version into current_version from public.customers where id = p_id and company_id = company for update;
    if not found then raise exception '顧客が存在しないか権限がありません'; end if;
    if current_version <> p_version then raise exception 'customer_edit_conflict' using errcode = '40001'; end if;
    update public.customers set company_name = btrim(p_values->>'company_name'),
        department = nullif(p_values->>'department',''), contact_name = nullif(p_values->>'contact_name',''),
        email = nullif(p_values->>'email',''), phone = nullif(p_values->>'phone',''),
        closing_day = nullif(p_values->>'closing_day',''), payment_terms = nullif(p_values->>'payment_terms','')
    where id = p_id and company_id = company returning id into result;
    if result is null then raise exception '顧客を更新する権限がありません'; end if;
    return result;
end $$;
revoke all on function public.update_customer_if_current(uuid,bigint,jsonb) from public, anon;
grant execute on function public.update_customer_if_current(uuid,bigint,jsonb) to authenticated;

-- Some development databases predate the AI confidence field.
alter table public.orders add column if not exists ai_confidence numeric;
create or replace function public.save_ai_order_with_lines(p_header jsonb, p_lines jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare result uuid; company uuid := public.get_my_company_id(); confidence numeric;
begin
    if auth.uid() is null or company is null then raise exception '所属会社を確認できません'; end if;
    confidence := nullif(p_header->>'ai_confidence','')::numeric;
    if confidence is not null and (confidence < 0 or confidence > 100 or confidence::text in ('NaN','Infinity','-Infinity')) then raise exception '解析結果を確認してください'; end if;
    -- The existing atomic saver checks customer/product ownership and recalculates tax.
    result := public.save_order_with_lines(null, p_header, p_lines);
    update public.orders set source_type = 'AI自動解析', ai_confidence = confidence
    where id = result and company_id = company;
    if not found then raise exception '受注の登録を確認できません'; end if;
    return result;
end $$;
revoke all on function public.save_ai_order_with_lines(jsonb,jsonb) from public, anon;
grant execute on function public.save_ai_order_with_lines(jsonb,jsonb) to authenticated;
commit;
notify pgrst, 'reload schema';
