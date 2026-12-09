begin;
create or replace function public.create_document_with_lines(p_kind text,p_header jsonb,p_lines jsonb) returns uuid
 language plpgsql security invoker set search_path='' as $$
 declare
 v_company uuid := public.get_my_company_id();
 v_id uuid;
 v_line jsonb;
 v_product uuid;
 v_supplier uuid;
 v_qty numeric; v_price numeric; v_rate numeric; v_amount numeric; v_tax numeric;
 rate_subtotals numeric[] := array_fill(0::numeric, array[11]);
 v_total numeric := 0; v_no integer := 0;
 begin

 if auth.uid() is null or v_company is null then raise exception '所属会社を確認できません'; end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)=0 then raise exception '明細を1行以上入力してください'; end if;

 if p_kind is null or p_kind not in ('quote','invoice') then raise exception '書類種別を確認してください'; end if;
 if not exists(select 1 from public.customers where id=(p_header->>'customer_id')::uuid and company_id=v_company) then raise exception '取引先を確認してください'; end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_product := nullif(v_line->>'product_id','')::uuid;
  if v_product is not null and not exists(select 1 from public.products where id=v_product and company_id=v_company) then raise exception '商品を確認してください'; end if;

  v_qty := (v_line->>'quantity')::numeric;
  v_price := (v_line->>'unit_price')::numeric;
  v_rate := (v_line->>'tax_rate')::numeric;
  if v_qty is null or v_qty<=0 or v_qty::text in ('NaN','Infinity','-Infinity')
    or v_price is null or v_price<0 or v_price::text in ('NaN','Infinity','-Infinity')
    or v_rate is null or v_rate not in (0,8,10) then raise exception '数量・単価・税率を確認してください'; end if;
  if nullif(trim(v_line->>'product_name'),'') is null then raise exception '商品名を確認してください'; end if;
  v_amount := v_qty*v_price;
  rate_subtotals[v_rate::integer + 1] := rate_subtotals[v_rate::integer + 1] + v_amount;
  v_total := v_total+v_amount;
 end loop;
    v_total := v_total + floor(rate_subtotals[9] * 8 / 100) + floor(rate_subtotals[11] * 10 / 100);
    rate_subtotals := array_fill(0::numeric, array[11]);
 if p_kind='quote' then
  insert into public.quotes(company_id,quote_number,customer_id,subject,total_amount,status,valid_until)
  values(v_company,p_header->>'quote_number',(p_header->>'customer_id')::uuid,p_header->>'subject',v_total,'下書き',nullif(p_header->>'valid_until','')::date) returning id into v_id;
 else
  insert into public.invoices(company_id,invoice_number,customer_id,issue_date,due_date,total_amount,status)
  values(v_company,p_header->>'invoice_number',(p_header->>'customer_id')::uuid,nullif(p_header->>'issue_date','')::date,nullif(p_header->>'due_date','')::date,v_total,'下書き') returning id into v_id;
 end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop

  v_qty := (v_line->>'quantity')::numeric;
  v_price := (v_line->>'unit_price')::numeric;
  v_rate := (v_line->>'tax_rate')::numeric;
  if v_qty is null or v_qty<=0 or v_qty::text in ('NaN','Infinity','-Infinity')
    or v_price is null or v_price<0 or v_price::text in ('NaN','Infinity','-Infinity')
    or v_rate is null or v_rate not in (0,8,10) then raise exception '数量・単価・税率を確認してください'; end if;
  if nullif(trim(v_line->>'product_name'),'') is null then raise exception '商品名を確認してください'; end if;
  v_amount := v_qty*v_price;
  v_tax := floor((rate_subtotals[v_rate::integer + 1] + v_amount) * v_rate / 100)
         - floor(rate_subtotals[v_rate::integer + 1] * v_rate / 100);
  rate_subtotals[v_rate::integer + 1] := rate_subtotals[v_rate::integer + 1] + v_amount;

  v_no := v_no+1;
  if p_kind='quote' then
   insert into public.quote_lines(company_id,quote_id,line_no,product_id,item_name,quantity,unit_price,amount,tax_rate,tax_amount,unit,delivery_date)
   values(v_company,v_id,v_no,nullif(v_line->>'product_id','')::uuid,v_line->>'product_name',v_qty,v_price,v_amount,v_rate,v_tax,v_line->>'unit',nullif(v_line->>'delivery_date','')::date);
  else
   insert into public.invoice_lines(company_id,invoice_id,line_no,item_name,quantity,unit_price,amount,tax_rate,tax_amount,unit,delivery_date)
   values(v_company,v_id,v_no,v_line->>'product_name',v_qty,v_price,v_amount,v_rate,v_tax,v_line->>'unit',nullif(v_line->>'delivery_date','')::date);
  end if;
 end loop;
 return v_id;
 end; $$;
 revoke all on function public.create_document_with_lines(text,jsonb,jsonb) from public,anon;
 grant execute on function public.create_document_with_lines(text,jsonb,jsonb) to authenticated;
 commit;
 notify pgrst,'reload schema';
