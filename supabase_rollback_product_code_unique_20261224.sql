-- Removes only this guard; does not revert or delete any product data.
-- Duplicate product codes can be registered again after this rollback.
begin;
drop index if exists public.products_company_code_unique;
commit;
