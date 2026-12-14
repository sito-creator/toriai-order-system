begin;
-- Preserve historical duplicates and their numbers. Serialize writes for each tenant/number.
create index if not exists orders_company_number_lookup
    on public.orders (company_id, btrim(order_number));
create or replace function public.guard_order_number()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    number_key text := nullif(btrim(new.order_number), '');
begin
    if number_key is null then return new; end if;
    if tg_op = 'UPDATE' then
        if new.company_id is not distinct from old.company_id
           and number_key is not distinct from btrim(old.order_number) then return new; end if;
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.company_id::text || ':' || number_key, 0));
    if exists (select 1 from public.orders where company_id = new.company_id
               and btrim(order_number) = number_key and id is distinct from new.id) then
        raise exception using errcode = '23505', message = 'duplicate_company_order_number';
    end if;
    return new;
end;
$$;
revoke all on function public.guard_order_number() from public;
drop trigger if exists guard_order_number on public.orders;
create trigger guard_order_number before insert or update of order_number, company_id on public.orders
for each row execute function public.guard_order_number();
commit;
