-- Optional rollback ONLY. Do not run during normal deployment.
-- Run before reverting the app to code that cannot supply payment_date.
-- Retain all recorded dates and the trigger that clears dates on cancellation.
begin;
create or replace function public.guard_invoice_payment_date() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
    if new.status is distinct from '入金済' then new.payment_date := null; end if;
    return new;
end $$;
commit;
notify pgrst, 'reload schema';
