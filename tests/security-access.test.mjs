import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Synthetic companies/users only. No network or live credentials.
const db = new PGlite();
const A='10000000-0000-4000-8000-000000000001', B='20000000-0000-4000-8000-000000000001';
const C='30000000-0000-4000-8000-000000000001';
const owner='00000000-0000-4000-8000-000000000001', member='00000000-0000-4000-8000-000000000002';
const foreign='00000000-0000-4000-8000-000000000003', system='00000000-0000-4000-8000-000000000004';
await db.exec(`
 create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth; create schema storage;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function auth.role() returns text language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claim.role',true),''),'authenticated')$$;
 grant usage on schema auth,storage,public to authenticated,anon,service_role;
 create table companies(id uuid primary key,name text,representative_name text,address text,registration_number text,
   invite_code text,staff_invite_code text,is_active boolean default true,franchise_id uuid,franchise_role text,company_type text,parent_company_id uuid);
 create table profiles(id uuid primary key,company_id uuid,role text,display_name text,email text,
   is_system_admin boolean default false,is_franchise_admin boolean default false);
 create function get_my_company_id() returns uuid language sql stable security definer set search_path='' as $$select company_id from public.profiles where id=auth.uid()$$;
 create function is_system_admin() returns boolean language sql stable security definer set search_path='' as $$select coalesce((select is_system_admin from public.profiles where id=auth.uid()),false)$$;
 create table company_invitations(id uuid primary key default gen_random_uuid(),company_id uuid,email text,role text,created_by uuid);
 create table company_payment_integrations(id uuid primary key default gen_random_uuid(),company_id uuid,status text);
 create table bank_accounts(id uuid primary key default gen_random_uuid(),company_id uuid,account_name text);
 create table tax_rates(id uuid primary key default gen_random_uuid(),company_id uuid,rate numeric);
 create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
 insert into companies(id,name,invite_code,staff_invite_code,company_type,parent_company_id) values
 ('${A}','FAKE A','FAKE-OWNER-A','FAKE-STAFF-A','tenant',null),
 ('${B}','FAKE B','FAKE-OWNER-B','FAKE-STAFF-B','tenant',null),
 ('${C}','FAKE child','FAKE-OWNER-C','FAKE-STAFF-C','customer','${A}');
 insert into profiles(id,company_id,role,display_name,is_system_admin) values
 ('${owner}','${A}','owner','OWNER',false),('${member}','${A}','member','MEMBER',false),
 ('${foreign}','${B}','owner','FOREIGN',false),('${system}','${B}','owner','SYSTEM',true);
 insert into bank_accounts(company_id,account_name) values('${A}','FAKE');
 insert into tax_rates(company_id,rate) values('${A}',10);
 insert into storage.objects(bucket_id,name) values('company_assets','${A}/logo.png'),('company_assets','${B}/stamp.png');
 alter table profiles enable row level security; alter table companies enable row level security;
 grant select,update on profiles,companies to authenticated;
 create policy profile_read on profiles for select to authenticated using(id=auth.uid() or company_id=get_my_company_id() or is_system_admin());
 create policy profile_self on profiles for update to authenticated using(id=auth.uid());
 create policy legacy_company_read on companies for select to authenticated using(true);
 create policy own_company_update on companies for update to authenticated using(id=get_my_company_id());
 alter table storage.objects enable row level security;
 grant select,insert,update,delete on storage.objects to authenticated;
 create policy legacy_asset_access on storage.objects for all to authenticated using(bucket_id='company_assets') with check(bucket_id='company_assets');
`);
for (const table of ['company_invitations','company_payment_integrations','bank_accounts','tax_rates']) {
 await db.exec(`alter table ${table} enable row level security; grant select,insert,update,delete on ${table} to authenticated;
 create policy legacy_company_scope on ${table} for all to authenticated using(company_id=get_my_company_id()) with check(company_id=get_my_company_id());`);
}
const phase2=await fs.readFile(new URL('../supabase_migration_pos_phase2.sql',import.meta.url),'utf8');
await db.exec(phase2.slice(0,phase2.indexOf('-- Restrictive policies'))+'COMMIT;');
async function actor(id,role='authenticated') {
 await db.exec('reset role');
 await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false)",[id,role]);
 await db.exec(`set role ${role}`);
}
await actor(member);
assert.equal((await db.query('select id from companies')).rows.length,3);
await db.query('update profiles set is_system_admin=true where id=$1',[member]);
assert.equal((await db.query('select is_system_admin() value')).rows[0].value,true);
await db.exec('reset role');await db.query('update profiles set is_system_admin=false where id=$1',[member]);
const migration=await fs.readFile(new URL('../supabase_migration_security_access_20261222.sql',import.meta.url),'utf8');
await db.exec(migration);await db.exec(migration);

await actor(member);
for (const [column,value] of [['is_system_admin','true'],['is_franchise_admin','true'],['role',"'owner'"],['company_id',`'${B}'`],['id',`'${foreign}'`],['email',"'changed@example.invalid'"]]) {
 await assert.rejects(db.query(`update profiles set ${column}=${value} where id=$1`,[member]),/permission denied/);
}
await db.query("update profiles set display_name='ALLOWED' where id=$1",[member]);
assert.equal((await db.query('select display_name from profiles where id=$1',[member])).rows[0].display_name,'ALLOWED');
assert.deepEqual((await db.query('select id from companies')).rows.map(r=>r.id),[A]);
await assert.rejects(db.query('select invite_code from companies'),/permission denied/);
await assert.rejects(db.query("update companies set franchise_id=$1 where id=$2",[B,A]),/permission denied/);
await assert.rejects(db.query('select security_get_invite_codes($1)',[A]),/管理権限/);
await assert.rejects(db.query('select security_rotate_invite_code($1,$2)',[A,'staff']),/管理権限/);
await assert.rejects(db.query('select security_update_member_role($1,$2)',[owner,'member']),/管理権限/);
await assert.rejects(db.query("insert into company_invitations(company_id,email,role,created_by) values($1,'fake@example.invalid','admin',$2)",[A,member]),/row-level security/);
assert.equal((await db.query("delete from storage.objects where name=$1 returning id",[B+'/stamp.png'])).rows.length,0);
assert.equal((await db.query("update storage.objects set name=$1 where name=$2 returning id",[A+'/replaced.png',A+'/logo.png'])).rows.length,0);
await assert.rejects(db.query("insert into storage.objects(bucket_id,name) values('company_assets',$1)",[A+'/member.png']),/row-level security/);
assert.equal((await db.query("update company_payment_integrations set status='disconnected' returning id")).rows.length,0);

await actor(owner);
assert.deepEqual(new Set((await db.query('select id from companies')).rows.map(r=>r.id)),new Set([A,C]));
assert.equal((await db.query('select security_get_invite_codes($1) codes',[A])).rows[0].codes.inviteCode,'FAKE-OWNER-A');
await assert.rejects(db.query('select security_get_invite_codes($1)',[B]),/管理権限/);
await db.query('select security_update_member_role($1,$2)',[member,'admin']);
assert.equal((await db.query('select role from profiles where id=$1',[member])).rows[0].role,'admin');
for(const [id,role] of [[owner,'member'],[foreign,'admin'],[member,'owner']]) {
 await assert.rejects(db.query('select security_update_member_role($1,$2)',[id,role]),/変更/);
}
await db.query('select security_update_member_role($1,$2)',[member,'member']);
assert.equal((await db.query("update storage.objects set name=$1 where name=$2 returning id",[A+'/renamed.png',A+'/logo.png'])).rows.length,1);
await assert.rejects(db.query("update storage.objects set name=$1 where name=$2",[B+'/cross.png',A+'/renamed.png']),/row-level security/);
assert.equal((await db.query("delete from storage.objects where name=$1 returning id",[B+'/stamp.png'])).rows.length,0);
await db.query("insert into company_invitations(company_id,email,role,created_by) values($1,'fake@example.invalid','member',$2)",[A,owner]);
await assert.rejects(db.query("insert into company_invitations(company_id,email,role,created_by) values($1,'fake@example.invalid','owner',$2)",[A,owner]),/row-level security/);
await db.query("update bank_accounts set account_name='ACTIVE' where company_id=$1",[A]);
for(const mode of ['suspended','readonly']) {
 await db.exec('reset role');
 await db.query(`insert into tenant_contracts(company_id,starts_on,suspend_on,ends_on,readonly_after_end)
 values($1,'2000-01-01',$2,$3,$4) on conflict(company_id) do update set suspend_on=excluded.suspend_on,ends_on=excluded.ends_on,readonly_after_end=excluded.readonly_after_end`,
 [A,mode==='suspended'?'2001-01-01':null,mode==='readonly'?'2001-01-01':null,mode==='readonly']);
 await actor(owner);
 assert.equal((await db.query('select my_tenant_access() access')).rows[0].access,mode);
 assert.equal((await db.query("update bank_accounts set account_name='BLOCKED' returning id")).rows.length,0);
 assert.equal((await db.query('update tax_rates set rate=8 returning id')).rows.length,0);
 await assert.rejects(db.query("insert into tax_rates(company_id,rate) values($1,8)",[A]),/契約状態|row-level security/);
 await assert.rejects(db.query('select security_rotate_invite_code($1,$2)',[A,'staff']),/管理権限/);
 await assert.rejects(db.query('select security_update_member_role($1,$2)',[member,'admin']),/管理権限/);
 await assert.rejects(db.query("insert into storage.objects(bucket_id,name) values('company_assets',$1)",[A+'/blocked.png']),/row-level security/);
}
await actor(system);
assert.equal((await db.query('select id from companies')).rows.length,3);
await actor('', 'anon');
await assert.rejects(db.query('select id from companies'),/permission denied/);
const preview=(await db.query('select * from lookup_company_invitation($1,$2)',['FAKE-STAFF-A','staff'])).rows;
assert.deepEqual(preview,[{id:A,name:'FAKE A',company_type:'tenant'}]);
assert.equal((await db.query('select * from lookup_company_invitation($1,$2)',['INVALID-CODE','staff'])).rows.length,0);
await assert.rejects(db.query('select security_get_invite_codes($1)',[A]),/permission denied/);
await assert.rejects(db.query('select security_update_member_role($1,$2)',[member,'admin']),/permission denied/);
await db.exec('reset role');await db.query('update companies set is_active=false where id=$1',[A]);
await actor('', 'anon');
assert.equal((await db.query('select * from lookup_company_invitation($1,$2)',['FAKE-STAFF-A','staff'])).rows.length,0);
await db.close();
console.log('PASS: security access migration twice; profile authority protected; tenant reads and invite secrets scoped; manager operations allowed; foreign/anonymous/member operations denied; asset path changes and contract write restrictions enforced');
