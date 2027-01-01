-- Prevent duplicate nonblank product codes within the same company.
-- Existing products are never renamed, merged, updated or deleted here.
begin;

-- Keep the preflight and index creation consistent with concurrent writes.
lock table public.products in share row exclusive mode;
do $$
begin
    if exists (
        select 1 from public.products
        where company_id is not null and nullif(btrim(product_code),'') is not null
        group by company_id,btrim(product_code) having count(*)>1
    ) then
        raise exception '商品コードが会社内で重複しています。既存データを確認してから再実行してください。'
            using errcode='23505',hint='このSQLは既存商品を自動で変更・削除しません。';
    end if;
end
$$;

create unique index if not exists products_company_code_unique
on public.products(company_id,(btrim(product_code)))
where company_id is not null and nullif(btrim(product_code),'') is not null;

commit;
