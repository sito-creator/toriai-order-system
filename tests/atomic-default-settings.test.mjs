import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {PGlite} from '@electric-sql/pglite';
import {loadModule} from './operation-fixture.mjs';
const db=new PGlite(),own='00000000-0000-0000-0000-000000000001',other='00000000-0000-0000-0000-000000000002';
await db.exec(`create role anon;create role authenticated;create schema auth;create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;create function get_my_company_id() returns uuid language sql stable as $$select '${own}'::uuid$$;
create table tax_rates(id uuid primary key default gen_random_uuid(),company_id uuid,name text,rate numeric,is_default boolean default false,created_at timestamptz default now());
create table bank_accounts(id uuid primary key default gen_random_uuid(),company_id uuid,bank_name text,branch_name text,account_type text,account_number text,account_name text,is_default boolean default false,created_at timestamptz default now());
create function fail_setting_insert() returns trigger language plpgsql as $$begin if TG_TABLE_NAME='tax_rates' then if new.name='FAIL' then raise exception 'forced setting failure';end if;else if new.bank_name='FAIL' then raise exception 'forced setting failure';end if;end if;return new;end$$;`);
for(const table of ['tax_rates','bank_accounts'])await db.exec(`grant select,insert,update on ${table} to authenticated;alter table ${table} enable row level security;create policy own_read on ${table} for select to authenticated using(company_id=get_my_company_id());create policy own_insert on ${table} for insert to authenticated with check(company_id=get_my_company_id());create policy own_update on ${table} for update to authenticated using(company_id=get_my_company_id() and ${table==='tax_rates'?'name':'bank_name'}<>'DENY') with check(company_id=get_my_company_id());create trigger fail_insert before insert on ${table} for each row execute function fail_setting_insert();`);
const sql=await fs.readFile(new URL('../supabase_migration_atomic_default_settings_20261217.sql',import.meta.url),'utf8');await db.exec(sql);await db.exec(sql);
await db.query("select set_config('request.jwt.claim.sub',$1,false)",[own]);await db.exec('set role authenticated');
const save=(kind,values)=>db.query('select save_default_setting($1,$2) id',[kind,values]);
const value=(kind,name)=>kind==='tax'?{name,rate:5.5,is_default:true}:{bank_name:name,branch_name:'架空支店',account_type:'普通',account_number:'0000000',account_name:'架空テスト',is_default:true};
for(const [kind,table,label]of [['tax','tax_rates','name'],['bank','bank_accounts','bank_name']]) {
    const original=(await save(kind,value(kind,'OLD'))).rows[0].id;
    await assert.rejects(save(kind,value(kind,'FAIL')),/forced setting failure/);
    assert.equal((await db.query(`select is_default from ${table} where id=$1`,[original])).rows[0].is_default,true);
    assert.equal(Number((await db.query(`select count(*) c from ${table}`)).rows[0].c),1);
    await db.exec('reset role');await db.query(`update ${table} set ${label}='DENY' where id=$1`,[original]);await db.exec('set role authenticated');
    await assert.rejects(save(kind,value(kind,'NEW')),/権限/);
    assert.equal((await db.query(`select is_default from ${table} where id=$1`,[original])).rows[0].is_default,true);
    await db.exec('reset role');await db.query(`update ${table} set ${label}='OLD' where id=$1`,[original]);await db.exec('set role authenticated');
    const next=(await save(kind,{...value(kind,'NEW'),company_id:other})).rows[0].id;
    assert.equal(Number((await db.query(`select count(*) c from ${table} where is_default`)).rows[0].c),1);
    assert.equal((await db.query(`select company_id from ${table} where id=$1`,[next])).rows[0].company_id,own);
    await assert.rejects(save(kind,{...value(kind,'BAD'),id:other}),/存在/);
}
await db.exec('reset role;set role anon');await assert.rejects(save('tax',value('tax','BAD')),/permission denied/);await db.close();

for(const kind of ['tax','bank'])for(const mode of ['ok','error','empty','foreign']){
    const calls=[],paths=[];const m=await loadModule('app/actions/settings.ts',{'@/utils/auth':{getCurrentCompanyId:async()=>own},'@/utils/supabase/server':{createClient:async()=>({rpc:async(name,args)=>{calls.push({name,args});return {data:mode==='empty'?null:'saved',error:mode==='error'?{code:'42501'}:null};},from(){throw Error('separate writes forbidden');}})},'next/cache':{revalidatePath:p=>paths.push(p)}});
    const promise=m[kind==='tax'?'saveTaxRate':'saveBankAccount'](mode==='foreign'?other:own,{...value(kind,'架空'),company_id:other,role:'owner'});
    if(mode==='ok'){await promise;assert.equal(calls.length,1);assert.equal(calls[0].name,'save_default_setting');assert.equal(calls[0].args.p_values.company_id,undefined);assert.equal(calls[0].args.p_values.role,undefined);assert.ok(paths.length);}
    else{await assert.rejects(promise);assert.equal(paths.length,0);if(mode==='foreign')assert.equal(calls.length,0);}
}
console.log('PASS: tax/bank default changes rollback on save failure and RLS partial reset; one default on success; tenant/anonymous guards; actual server actions use one whitelisted RPC and reject errors/no-result/foreign company');
