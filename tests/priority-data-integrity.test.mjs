import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const own='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002',user='00000000-0000-0000-0000-000000000003',customer='00000000-0000-0000-0000-000000000004',product='00000000-0000-0000-0000-000000000005';
await db.exec(`create role anon;create role authenticated;create schema auth;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to authenticated;
create function get_my_company_id() returns uuid language sql stable as $$select '${own}'::uuid$$;
create table customers(id uuid primary key,company_id uuid,company_name text,department text,contact_name text,email text,phone text,closing_day text,payment_terms text);
create table products(id uuid primary key,company_id uuid);
insert into customers(id,company_id,company_name) values('${customer}','${own}','架空顧客'),('${other}','${other}','他社');
insert into products values('${product}','${own}'),('${other}','${other}');
create table orders(id uuid primary key default gen_random_uuid(),company_id uuid,order_number text,customer_id uuid references customers(id),order_date date,delivery_date date,status text,source_type text,total_amount numeric,pos_sale_id uuid,ai_confidence numeric);
create table order_lines(id uuid primary key default gen_random_uuid(),company_id uuid,order_id uuid references orders(id),line_no integer,product_id uuid references products(id),quantity numeric,unit_price numeric,amount numeric,tax_rate numeric,tax_amount numeric,item_name text);
create function fail_header_delete() returns trigger language plpgsql as $$begin if old.order_number='FAIL-DELETE' then raise exception 'forced header failure';end if;return old;end$$;
create trigger fail_header_delete before delete on orders for each row execute function fail_header_delete();
create function fail_line_insert() returns trigger language plpgsql as $$begin if new.unit_price=99123 then raise exception 'forced line failure';end if;return new;end$$;
create trigger fail_line_insert before insert on order_lines for each row execute function fail_line_insert();`);
for(const [header,child,key]of [['quotes','quote_lines','quote_id'],['invoices','invoice_lines','invoice_id'],['purchases','purchase_lines','purchase_id']])await db.exec(`create table ${header}(id uuid primary key default gen_random_uuid(),company_id uuid);create table ${child}(id uuid primary key default gen_random_uuid(),company_id uuid,${key} uuid references ${header}(id));`);
for(const table of ['customers','products','orders','order_lines','quotes','quote_lines','invoices','invoice_lines','purchases','purchase_lines']){
 await db.exec(`grant select,insert,update,delete on ${table} to authenticated;alter table ${table} enable row level security;
 create policy read_own on ${table} for select to authenticated using(company_id=get_my_company_id());
 create policy insert_own on ${table} for insert to authenticated with check(company_id=get_my_company_id());
 create policy update_own on ${table} for update to authenticated using(company_id=get_my_company_id()) with check(company_id=get_my_company_id());
 create policy delete_own on ${table} for delete to authenticated using(company_id=get_my_company_id() ${table==='orders'?"and order_number<>'DENY-DELETE'":''});`);
}
for(const file of ['supabase_migration_order_notes_20261214.sql','supabase_migration_order_number_20261214.sql','supabase_migration_priority_data_integrity_20261217.sql'])await db.exec(await fs.readFile(new URL('../'+file,import.meta.url),'utf8'));
// Re-applying the new additive migration must be safe.
await db.exec(await fs.readFile(new URL('../supabase_migration_priority_data_integrity_20261217.sql',import.meta.url),'utf8'));
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);await db.exec('set role authenticated');
const header=n=>({order_number:n,customer_id:customer,order_date:'2026-12-17',delivery_date:null,ai_confidence:95});
const line={product_id:product,product_name:'架空商品',quantity:1,unit_price:500,tax_rate:10,unit:'冊'};
const save=async(n,lines=[line])=>(await db.query('select save_ai_order_with_lines($1,$2) id',[header(n),lines])).rows[0].id;
const a=await save('GOOD'),fail=await save('FAIL-DELETE'),deny=await save('DENY-DELETE');
const del=(kind,ids)=>db.query('select delete_business_documents($1,$2::uuid[])',[kind,ids]);
for(const [ids,pattern]of [[[a,fail],/forced header failure/],[[deny],/件数/],[[a,other],/権限/],[[a,a],/対象/]]){
 await assert.rejects(del('orders',ids),pattern);
 assert.equal(Number((await db.query('select count(*) c from order_lines where order_id=$1',[a])).rows[0].c),1);
}
assert.equal(Number((await db.query('select count(*) c from order_lines where order_id=$1',[deny])).rows[0].c),1,'RLS-denied header delete restores lines');
await del('orders',[a]);assert.equal((await db.query('select id from orders where id=$1',[a])).rows.length,0);
for(const [h,c,k]of [['quotes','quote_lines','quote_id'],['invoices','invoice_lines','invoice_id'],['purchases','purchase_lines','purchase_id']]){
 const id=(await db.query(`insert into ${h}(company_id) values($1) returning id`,[own])).rows[0].id;
 await db.query(`insert into ${c}(company_id,${k}) values($1,$2)`,[own,id]);await del(h,[id]);assert.equal(Number((await db.query(`select count(*) c from ${c}`)).rows[0].c),0);
}
const pos=await save('POS');await db.query('update orders set pos_sale_id=gen_random_uuid() where id=$1',[pos]);await assert.rejects(del('orders',[pos]),/POS/);
const update=(version,values)=>db.query('select update_customer_if_current($1,$2,$3)',[customer,version,{company_name:'架空顧客',...values}]);
await update(0,{department:'先に保存した部署'});
await assert.rejects(update(0,{phone:'03-0000-0000'}),/customer_edit_conflict/);
let row=(await db.query('select * from customers where id=$1',[customer])).rows[0];assert.equal(row.department,'先に保存した部署');assert.equal(row.phone,null);assert.equal(Number(row.edit_version),1);
await db.query("update customers set contact_name='別経路の変更' where id=$1",[customer]);
await assert.rejects(update(1,{}),/customer_edit_conflict/);
await assert.rejects(db.query('select update_customer_if_current($1,0,$2)',[other,{company_name:'他社変更'}]),/権限/);
const id=await save('AI-MIXED',[line,{...line,quantity:2,unit_price:100,tax_rate:8}]);
row=(await db.query('select * from orders where id=$1',[id])).rows[0];assert.equal(row.source_type,'AI自動解析');assert.equal(Number(row.total_amount),766);assert.equal(Number(row.ai_confidence),95);
assert.equal((await db.query('select * from order_lines where order_id=$1',[id])).rows.length,2);
const count=Number((await db.query('select count(*) c from orders')).rows[0].c);
await assert.rejects(save('FAIL-LINE',[{...line,unit_price:99123}]),/forced line failure/);
assert.equal(Number((await db.query('select count(*) c from orders')).rows[0].c),count);
await assert.rejects(db.query('select save_ai_order_with_lines($1,$2)',[{...header('FOREIGN'),customer_id:other},[line]]),/取引先/);
await db.exec('reset role;set role anon');await assert.rejects(del('orders',[fail]),/permission denied/);
await db.close();console.log('PASS: atomic four-document deletion; full rollback on header failure/RLS denial; tenant/POS/anonymous guards; customer stale-version rejection including non-UI writers; atomic AI header+lines and server tax calculation');
