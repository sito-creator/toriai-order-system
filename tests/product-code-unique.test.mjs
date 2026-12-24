import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
import {loadModule,hooks,nodes} from './operation-fixture.mjs';
import * as csv from '../utils/product-csv.ts';
import * as master from '../utils/master-csv.ts';

const A='10000000-0000-4000-8000-000000000001',B='20000000-0000-4000-8000-000000000001';
const db=new PGlite();
const migration=await readFile(new URL('../supabase_migration_product_code_unique_20261224.sql',import.meta.url),'utf8');
const rollback=await readFile(new URL('../supabase_rollback_product_code_unique_20261224.sql',import.meta.url),'utf8');
await db.exec(`create table products(id uuid primary key default gen_random_uuid(),company_id uuid,product_code text,product_name text,
 standard_price numeric,price numeric,cost_price numeric,unit text,category text,is_active boolean,tax_rate numeric);`);

// The migration stops on legacy duplicates and never rewrites them.
await db.query('insert into products(company_id,product_code) values($1,$2),($1,$3)',[A,'LEGACY',' LEGACY ']);
await assert.rejects(db.exec(migration),e=>e.code==='23505'&&e.message.includes('既存データ'));
await db.exec('rollback');
assert.equal((await db.query('select count(*)::int n from products')).rows[0].n,2);
assert.equal((await db.query("select to_regclass('public.products_company_code_unique') value")).rows[0].value,null);
// Isolated synthetic test data only.
await db.exec('truncate products');
await db.exec(migration);await db.exec(migration);
const insert=(company,code)=>db.query('insert into products(company_id,product_code) values($1,$2) returning id',[company,code]);
const saved=(await insert(A,'SKU-1')).rows[0].id;
await assert.rejects(insert(A,'SKU-1'),e=>e.code==='23505');
await assert.rejects(insert(A,' SKU-1 '),e=>e.code==='23505');
await insert(B,'SKU-1'); // Another company may use the same code.
for(const code of [null,null,'','', ' ','  '])await insert(A,code);
await insert(A,'sku-1'); // Preserve existing case-sensitive code semantics.
const other=(await insert(A,'SKU-2')).rows[0].id;
await db.query('update products set product_code=$1 where id=$2',['SKU-1',saved]);
await assert.rejects(db.query('update products set product_code=$1 where id=$2',['SKU-1',other]),e=>e.code==='23505');
assert.equal((await db.query('select product_code from products where id=$1',[other])).rows[0].product_code,'SKU-2');

// Exercise the real CSV action against the real local Postgres index.
const paths=[];
const supabase={from(table){assert.equal(table,'products');return {insert(rows){return {select:async()=>{
 const fields=['company_id','product_code','product_name','standard_price','price','cost_price','unit','category','is_active','tax_rate'];
 const values=rows.flatMap(row=>fields.map(field=>row[field]));
 const tuples=rows.map((_,i)=>'('+fields.map((_,j)=>'$'+(i*fields.length+j+1)).join(',')+')').join(',');
 try{return {data:(await db.query(`insert into products(${fields.join(',')}) values ${tuples} returning id`,values)).rows,error:null};}
 catch(error){return {data:null,error:{code:error.code}};}
 }};}};}};
const api=await loadModule('app/actions/csv.ts',{
 '@/utils/product-csv':csv,'@/utils/master-csv':master,
 '@/utils/auth':{getCurrentCompanyId:async()=>A},'@/utils/supabase/server':{createClient:async()=>supabase},
 'next/cache':{revalidatePath:p=>paths.push(p)}
});
const form=rows=>{const f=new FormData();f.set('file',new File(['商品コード,商品名,標準単価\n'+rows],'synthetic.csv'));return f;};
assert.equal((await api.importProductsCsv(form('CSV-1,架空,1234'))).count,1);
paths.length=0;
const duplicate=await api.importProductsCsv(form('CSV-1,架空,1234'));
assert.equal(duplicate.success,false);assert.match(duplicate.error,/同じ会社内/);assert.equal(paths.length,0);
assert.equal((await db.query('select count(*)::int n from products where company_id=$1 and product_code=$2',[A,'CSV-1'])).rows[0].n,1);
const mixed=await api.importProductsCsv(form('CSV-NEW,先行正常行,100\nCSV-1,既存コード,200'));
assert.equal(mixed.success,false);
assert.equal((await db.query("select count(*)::int n from products where product_code='CSV-NEW'")).rows[0].n,0);
const competing=await Promise.all([api.importProductsCsv(form('CSV-RACE,架空,100')),api.importProductsCsv(form('CSV-RACE,架空,100'))]);
assert.equal(competing.filter(r=>r.success).length,1);assert.equal(competing.filter(r=>r.error).length,1);
assert.equal((await db.query("select count(*)::int n from products where product_code='CSV-RACE'")).rows[0].n,1);

// Expected server validation failures must show an error, never a success count.
const h=hooks(),alerts=[];
const ui=await loadModule('app/components/csv-import-button.tsx',{react:h.react},{alert:message=>alerts.push(message)});
const render=()=>{h.reset();return ui.default({action:async()=>duplicate});};
let tree=render();await nodes(tree,n=>n.type==='form')[0].props.action(new FormData());
assert.equal(alerts.length,1);assert.match(alerts[0],/同じ会社内/);assert.ok(!alerts[0].includes('完了'));
tree=render();assert.equal(nodes(tree,n=>n.type==='button')[0].props.disabled,false);

const count=(await db.query('select count(*)::int n from products')).rows[0].n;
await db.exec(rollback);await db.exec(rollback);
assert.equal((await db.query('select count(*)::int n from products')).rows[0].n,count);
await insert(A,'SKU-1');
await db.close();
console.log('PASS: real SQL preflight/idempotence; company-scoped insert/update uniqueness; blank/case behavior; atomic CSV batches; competing imports; expected UI error; data-preserving rollback');
