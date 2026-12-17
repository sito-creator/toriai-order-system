-- Optional rollback ONLY after coordination. Removes protections, preserves quote snapshots.
-- Never use as a normal forward migration. Reapply the forward SQL to restore protections.
begin;
drop trigger if exists validate_purchase_number on public.purchases;
drop trigger if exists freeze_quote_customer on public.quotes;
drop trigger if exists validate_invoice_dates on public.invoices;
drop index if exists public.purchases_supplier_number_unique;
drop function if exists public.validate_purchase_number();
drop function if exists public.freeze_quote_customer();
drop function if exists public.validate_invoice_dates();
commit;
notify pgrst,'reload schema';
