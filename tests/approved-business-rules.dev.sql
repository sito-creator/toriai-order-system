-- DEV ONLY: toriai-dev-morikawa. Authenticated assertions; every test write rolls back.
-- Never include in production migration order.
begin;
select set_config('request.jwt.claim.sub',(select p.id::text from public.profiles p join public.companies c on c.id=p.company_id where c.name='【開発専用】Toriai テスト商店' limit 1),true);
set local role authenticated;
do $$
declare
    company uuid:=public.get_my_company_id(); customer uuid; supplier uuid; other_supplier uuid; sp uuid;
    number text:='QA-APPROVED-DB-'||gen_random_uuid()::text;
    v_purchase_id uuid; quote_id uuid; old_name text; snapshot jsonb; bad_rejected boolean:=false;
    lines jsonb; header jsonb; before_invoices bigint; saved_invoice uuid;
begin
    if company is null then raise exception 'Development test company not found'; end if;
    select id,company_name into customer,old_name from public.customers where company_id=company and company_name='QA-FIXCSV-架空顧客1217';
    if customer is null then raise exception 'Expected fictional QA customer not found'; end if;
    select id,supplier_id into sp,supplier from public.supplier_products where company_id=company and supplier_product_code='QA-FIXCSV-1217' and min_order_qty=3;
    if sp is null or supplier is null then raise exception 'Expected minimum-3 QA supplier product not found'; end if;
    insert into public.suppliers(company_id,company_name) values(company,'QA-APPROVED-DB-架空仕入先') returning id into other_supplier;
    lines:=jsonb_build_array(jsonb_build_object('supplier_product_id',sp,'product_name','架空検証','quantity',1,'unit_price',500,'tax_rate',10,'unit','箱'));
    header:=jsonb_build_object('supplier_id',supplier,'purchase_number',number,'purchase_date','2026-12-17');
    v_purchase_id:=public.create_purchase_with_lines(header,lines);
    if (select count(*) from public.purchase_lines l where l.purchase_id=v_purchase_id and l.quantity=1)<>1 then raise exception 'Below-minimum exception not saved'; end if;
    begin
        perform public.create_purchase_with_lines(header,lines);
    exception when unique_violation then bad_rejected:=true;
    end;
    if not bad_rejected then raise exception 'Duplicate purchase was accepted'; end if;
    -- Same number with a different supplier is valid; unlinked fictional lines are permitted.
    perform public.create_purchase_with_lines(jsonb_set(header,'{supplier_id}',to_jsonb(other_supplier)),jsonb_build_array(jsonb_build_object('product_name','別仕入先の架空商品','quantity',1,'unit_price',100,'tax_rate',0)));
    lines:=jsonb_build_array(jsonb_build_object('product_name','架空検証','quantity',1,'unit_price',100,'tax_rate',10,'unit','個'));
    header:=jsonb_build_object('customer_id',customer,'quote_number',number,'subject','QA snapshot rollback');
    quote_id:=public.create_document_with_lines('quote',header,lines);
    select customer_snapshot into snapshot from public.quotes where id=quote_id;
    if snapshot->>'company_name' is distinct from old_name then raise exception 'Initial quote snapshot missing'; end if;
    update public.customers set company_name='QA-APPROVED-DB-一時変更' where id=customer and company_id=company;
    update public.quotes set status='送付済',customer_snapshot='{"company_name":"spoof"}'::jsonb where id=quote_id;
    if (select customer_snapshot from public.quotes where id=quote_id) is distinct from snapshot then raise exception 'Quote snapshot changed'; end if;
    select count(*) into before_invoices from public.invoices;
    bad_rejected:=false;
    header:=jsonb_build_object('customer_id',customer,'invoice_number',number,'issue_date','2026-12-17','due_date','2026-12-16');
    begin
        perform public.create_document_with_lines('invoice',header,lines);
    exception when check_violation then bad_rejected:=true;
    end;
    if not bad_rejected or (select count(*) from public.invoices)<>before_invoices then raise exception 'Invalid invoice dates were saved'; end if;
    saved_invoice:=public.create_document_with_lines('invoice',jsonb_set(header,'{due_date}','"2026-12-17"'::jsonb),lines);
    if saved_invoice is null then raise exception 'Same-day invoice was rejected'; end if;
end $$;
rollback;
select 'PASS: authenticated purchase duplicate/minimum exception, quote snapshot, invoice dates; all rolled back' as result;
