-- A01: additive schema; do not guess dates for existing paid invoices.
begin;
alter table public.invoices add column if not exists payment_date date;
comment on column public.invoices.payment_date is 'Confirmed payment date; NULL means unrecorded, not issue_date';
create or replace function public.guard_invoice_payment_date() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
    if new.status is distinct from '入金済' then
        new.payment_date := null;
    elsif new.payment_date is null then
        if TG_OP = 'INSERT' then
            raise exception '入金日を指定して消込してください';
        elsif old.status is distinct from '入金済' then
            raise exception '入金日を指定して消込してください';
        end if;
        -- Existing paid rows with an unknown date remain explicitly unknown.
    end if;
    return new;
end $$;
drop trigger if exists invoice_payment_date_guard on public.invoices;
create trigger invoice_payment_date_guard before insert or update on public.invoices
for each row execute function public.guard_invoice_payment_date();
commit;
notify pgrst, 'reload schema';
