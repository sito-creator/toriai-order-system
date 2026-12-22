import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const db=new PGlite(),company='10000000-0000-4000-8000-000000000001';
const invoice='20000000-0000-4000-8000-000000000001',other='20000000-0000-4000-8000-000000000002';
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table invoices(id uuid primary key,company_id uuid,total_amount numeric,status text,payment_date date);
 create table invoice_payment_links(id uuid primary key default gen_random_uuid(),company_id uuid,invoice_id uuid,
 provider text,provider_payment_id text unique,provider_account_id text,amount bigint,currency text,status text,paid_at timestamptz,updated_at timestamptz);
 create function payment_date_guard() returns trigger language plpgsql as $$begin
   if new.status='入金済' and new.payment_date is null then raise exception '入金日が必要です'; end if;return new;end$$;
 create trigger payment_guard before update on invoices for each row execute function payment_date_guard();
 create function link_failure() returns trigger language plpgsql as $$begin
   if current_setting('test.link_failure',true)='yes' then raise exception 'simulated link failure'; end if; return new;end$$;
 create trigger link_failure before update on invoice_payment_links for each row execute function link_failure();
 insert into invoices values('${invoice}','${company}',2180,'発行済',null),('${other}','${company}',2180,'発行済',null);
 insert into invoice_payment_links(company_id,invoice_id,provider,provider_payment_id,provider_account_id,amount,currency,status)
 values('${company}','${invoice}','stripe','cs_fake','acct_fake',2180,'jpy','active');`);
const sql=await fs.readFile(new URL('../supabase_migration_security_invoice_payment_20261222.sql',import.meta.url),'utf8');
await db.exec(sql);await db.exec(sql);
const pay=(args={})=>db.query('select security_apply_invoice_payment($1,$2,$3,$4,$5,$6) result',
 [args.session??'cs_fake',args.account??'acct_fake',args.invoice??invoice,args.amount??2180,args.currency??'jpy',args.time??'2026-12-20T16:00:00Z']);
for(const role of ['anon','authenticated']){
 await db.exec(`set role ${role}`);await assert.rejects(pay(),/permission denied/);await db.exec('reset role');
}
await db.exec('set role service_role');
for(const args of [{account:'acct_other'},{session:'cs_other'},{invoice:other},{amount:100},{currency:'usd'},{time:'2999-01-01T00:00:00Z'}])await assert.rejects(pay(args));
await db.exec('reset role');
assert.equal((await db.query('select status from invoices where id=$1',[invoice])).rows[0].status,'発行済');
assert.equal((await db.query('select status from invoice_payment_links')).rows[0].status,'active');
await db.exec("select set_config('test.link_failure','yes',false);set role service_role");
await assert.rejects(pay(),/simulated link failure/);
await db.exec('reset role');
assert.equal((await db.query('select status,payment_date from invoices where id=$1',[invoice])).rows[0].status,'発行済');
await db.exec("select set_config('test.link_failure','no',false);set role service_role");
assert.equal((await pay()).rows[0].result,'applied');
assert.equal((await pay({time:'2026-12-21T16:00:00Z'})).rows[0].result,'already_applied');
await db.exec('reset role');
const actual=(await db.query('select status,payment_date::text from invoices where id=$1',[invoice])).rows[0];
assert.deepEqual(actual,{status:'入金済',payment_date:'2026-12-21'});
assert.equal((await db.query('select paid_at::text from invoice_payment_links')).rows[0].paid_at,'2026-12-20 16:00:00+00');
await db.query("insert into invoice_payment_links(company_id,invoice_id,provider,provider_payment_id,provider_account_id,amount,currency,status) values($1,$2,'stripe','cs_duplicate','acct_fake',2180,'jpy','active')",[company,invoice]);
await db.exec('set role service_role');await assert.rejects(pay({session:'cs_duplicate'}),/すでに入金済/);
await db.exec('reset role');
// Previously inconsistent paid-link/unpaid-invoice records can be repaired atomically.
await db.query("update invoices set status='発行済',payment_date=null where id=$1",[invoice]);
await db.exec('set role service_role');assert.equal((await pay()).rows[0].result,'applied');
await db.close();
console.log('PASS: invoice payment SQL is service-only, validates account/session/invoice/amount/currency, preserves JST date, rolls back both writes on failure, handles duplicate notifications and repairs incomplete prior reflection');
