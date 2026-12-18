-- A04/A13/A20. No customer data is backfilled or rewritten.
-- Stop on existing duplicate purchase numbers; review them separately, never auto-delete.
begin;
create unique index if not exists purchases_supplier_number_unique
on public.purchases(company_id, (coalesce(supplier_id,'00000000-0000-0000-0000-000000000000'::uuid)), (btrim(purchase_number)))
where nullif(btrim(purchase_number),'') is not null;

create or replace function public.validate_purchase_number()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
    if TG_OP='INSERT' or new.purchase_number is distinct from old.purchase_number then
        new.purchase_number:=nullif(btrim(new.purchase_number),'');
        if new.purchase_number is null then raise exception '発注番号を入力してください' using errcode='23514'; end if;
    end if;
    return new;
end $$;
drop trigger if exists validate_purchase_number on public.purchases;
create trigger validate_purchase_number before insert or update of purchase_number on public.purchases
for each row execute function public.validate_purchase_number();

alter table public.quotes add column if not exists customer_snapshot jsonb;
alter table public.quotes add column if not exists customer_snapshot_at timestamptz;
create or replace function public.freeze_quote_customer()
returns trigger language plpgsql security invoker set search_path='' as $$
declare customer jsonb;
begin
    if TG_OP='UPDATE' and old.customer_snapshot is not null then
        if new.customer_id is distinct from old.customer_id or new.company_id is distinct from old.company_id then
            raise exception '発行済み見積書の顧客は変更できません' using errcode='23514';
        end if;
        new.customer_snapshot:=old.customer_snapshot;
        new.customer_snapshot_at:=old.customer_snapshot_at;
        return new;
    end if;
    -- Ignore client-supplied historical fields. Only the DB reads the current own-company master.
    new.customer_snapshot:=null;
    new.customer_snapshot_at:=null;
    -- New quotes can be printed immediately, even as drafts: capture on creation.
    -- Legacy drafts first capture on send/approval; existing issued history stays unknown.
    if TG_OP='INSERT' or (new.status in ('送付済','承認済') and old.status='下書き') then
        select to_jsonb(c) into customer from public.customers c
        where c.id=new.customer_id and c.company_id=new.company_id for share;
        if customer is null then raise exception '見積書の顧客情報を確認できません' using errcode='23514'; end if;
        new.customer_snapshot:=jsonb_build_object(
            'company_name',customer->'company_name','department',customer->'department',
            'contact_name',customer->'contact_name','email',customer->'email','phone',customer->'phone',
            'postal_code',customer->'postal_code','address',customer->'address');
        new.customer_snapshot_at:=statement_timestamp();
    end if;
    -- Already-issued legacy rows without snapshots stay unknown. Never invent history.
    return new;
end $$;
drop trigger if exists freeze_quote_customer on public.quotes;
create trigger freeze_quote_customer before insert or update on public.quotes
for each row execute function public.freeze_quote_customer();

create or replace function public.validate_invoice_dates()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
    if TG_OP='INSERT' or new.issue_date is distinct from old.issue_date or new.due_date is distinct from old.due_date then
        if new.issue_date is null or new.due_date is null or new.due_date<new.issue_date then
            raise exception '支払期日は請求日以降の日付にしてください' using errcode='23514';
        end if;
    end if;
    return new;
end $$;
drop trigger if exists validate_invoice_dates on public.invoices;
create trigger validate_invoice_dates before insert or update of issue_date,due_date on public.invoices
for each row execute function public.validate_invoice_dates();

revoke all on function public.validate_purchase_number(),public.freeze_quote_customer(),public.validate_invoice_dates() from public,anon;
commit;
notify pgrst,'reload schema';
