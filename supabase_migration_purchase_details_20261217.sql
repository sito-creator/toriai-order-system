-- A02: retain the existing atomic purchase saver and extend it transactionally.
begin;
alter table public.purchases add column if not exists notes text;
alter table public.purchases add column if not exists department text;
create or replace function public.create_purchase_with_details(p_header jsonb,p_lines jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare result uuid; company uuid:=public.get_my_company_id();
begin
    if auth.uid() is null or company is null then raise exception '所属会社を確認できません'; end if;
    result:=public.create_purchase_with_lines(p_header,p_lines);
    update public.purchases set notes=nullif(p_header->>'notes',''), department=nullif(p_header->>'department','')
    where id=result and company_id=company;
    if not found then raise exception '発注の備考・部門を保存できません'; end if;
    return result;
end $$;
revoke all on function public.create_purchase_with_details(jsonb,jsonb) from public,anon;
grant execute on function public.create_purchase_with_details(jsonb,jsonb) to authenticated;
commit;
notify pgrst,'reload schema';
