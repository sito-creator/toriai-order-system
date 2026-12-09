begin;

create or replace function public.delete_tenant_with_accounts(target_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    admin_company uuid;
    company_ids uuid[];
    account_ids uuid[];
begin
    select company_id into admin_company from public.profiles
    where id = auth.uid() and is_system_admin for share;
    if admin_company is null then
        raise exception 'この操作はシステム管理者のみ実行できます';
    end if;

    perform 1 from public.companies where id = target_id for update;
    if not found then
        raise exception '対象会社が見つかりません';
    end if;

    select array_agg(id) into company_ids from (
        select id from public.companies
        where id = target_id or parent_company_id = target_id
        order by id for update
    ) as targets;
    if admin_company = any(company_ids) then
        raise exception '自社は削除できません';
    end if;

    if exists (select 1 from public.tenant_contracts where company_id = any(company_ids))
        or exists (select 1 from public.pos_inventory_movements where company_id = any(company_ids))
        or exists (select 1 from public.pos_tax_rules where company_id = any(company_ids))
        or exists (select 1 from public.pos_sales where company_id = any(company_ids)) then
        raise exception '契約またはPOSの保管データがあるため削除できません。契約設定から利用を停止してください。';
    end if;

    select array_agg(id) into account_ids from (
        select id from public.profiles where company_id = any(company_ids)
        order by id for update
    ) as members;

    delete from public.company_invitations where company_id = any(company_ids);
    if to_regclass('public.franchise_members') is not null then
        delete from public.franchise_members where company_id = any(company_ids);
    end if;
    delete from public.profiles where id = any(account_ids);
    delete from auth.users where id = any(account_ids);

    update public.companies set franchise_id = null
    where id = any(company_ids) or franchise_id in (
        select id from public.franchises where owner_company_id = any(company_ids)
    );
    delete from public.franchises where owner_company_id = any(company_ids);
    delete from public.companies where id = any(company_ids);
end;
$$;

revoke all on function public.delete_tenant_with_accounts(uuid) from public, anon;
grant execute on function public.delete_tenant_with_accounts(uuid) to authenticated;

commit;
