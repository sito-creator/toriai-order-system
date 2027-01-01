import assert from 'node:assert/strict';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import { loadModule } from './operation-fixture.mjs';
import { authRedirectTarget } from '../utils/auth-redirect.ts';
import { buildJournalCsv } from '../utils/journal-csv.ts';
const req=createRequire(import.meta.url),{NextResponse}=req('next/server');
const next={'next/server':{NextResponse}},origin='https://app.example.invalid';

for(const target of ['//other.invalid','/\\other.invalid','https://other.invalid','/\n/other.invalid','/\t/other.invalid',null]) {
 assert.equal(authRedirectTarget(origin,target).href,origin+'/dashboard');
}
assert.equal(authRedirectTarget(origin,'/orders?view=open#row').href,origin+'/orders?view=open#row');
for(const file of ['app/auth/callback/route.ts','app/auth/confirm/route.ts']) {
 const m=await loadModule(file,{...next,'@/utils/auth-redirect':{authRedirectTarget},'@/utils/supabase/server':{createClient:async()=>({auth:{exchangeCodeForSession:async()=>({error:null}),verifyOtp:async()=>({error:null})}})}});
 const url=origin+'/auth?code=fake&token_hash=fake&type=email&next='+encodeURIComponent('/\\other.invalid');
 assert.equal((await m.GET({url})).headers.get('location'),origin+'/dashboard');
}

const entry={id:'fake',date:'2026-12-20',debit_account:'売掛金',credit_account:'売上高',amount:2180,description:'架空',source_type:'発注',source_number:'FAKE-1'};
for(const unsafe of ['=1+1','+1+1','-1+1','@SUM(1,1)',' \t=1+1','\u0000=1+1']) {
 const csv=new TextDecoder().decode(buildJournalCsv([{...entry,source_number:unsafe}]).bytes);
 assert.ok(csv.includes('"\''+unsafe+'"'));
 const format={columns:[{header:'伝票番号',field:'source_number',fixedValue:''}],encoding:'utf-8',delimiter:','};
 assert.throws(()=>buildJournalCsv([{...entry,source_number:unsafe}],format),/数式/);
}
assert.ok(new TextDecoder().decode(buildJournalCsv([{...entry,amount:-100}]).bytes).includes('"-100"'));
for(const field of ['header','fixedValue']) {
 const col={header:'番号',field:'fixed',fixedValue:'safe'};col[field]='=1+1';
 assert.throws(()=>buildJournalCsv([entry],{columns:[col],encoding:'utf-8',delimiter:','}),/数式/);
}
for(const file of ['app/api/seed/route.ts','app/api/debug/route.ts']) {
 const m=await loadModule(file);const r=await m.GET();assert.equal(r.status,404);assert.equal(r.headers.get('cache-control'),'no-store');
}

for(const mode of ['ok','error','empty','invalid']) {
 let calls=0;const m=await loadModule('app/api/invite/[code]/route.ts',{...next,'@/utils/supabase/server':{createClient:async()=>({rpc:async(name,args)=>{
  calls++;assert.equal(name,'lookup_company_invitation');assert.equal(args.p_kind,'staff');
  return {data:mode==='empty'?[]:[{id:'fake-company',name:'FAKE',company_type:'tenant',invite_code:'NEVER-RETURN'}],error:mode==='error'?{message:'INTERNAL-DETAIL'}:null};
 }})}});
 const r=await m.GET({nextUrl:new URL(origin+'/?kind=staff')},{params:Promise.resolve({code:mode==='invalid'?'!':'FAKE-CODE'})});
 assert.equal(r.status,{ok:200,error:503,empty:404,invalid:400}[mode]);
 const body=JSON.stringify(await r.json());assert.equal(body.includes('INTERNAL-DETAIL')||body.includes('NEVER-RETURN'),false);
 assert.equal(r.headers.get('cache-control'),'no-store');assert.equal(calls,mode==='invalid'?0:1);
}

function database(role,saveError=false) {
 const calls=[];return {calls,db:{auth:{getUser:async()=>({data:{user:{id:'fake-user',email:'fake@example.invalid'}}})},rpc:async()=>({data:'active',error:null}),from(table){
  let write=false;const q={select(){return q},eq(){return q},update(){write=true;return q},maybeSingle:async()=>({data:{id:'fake-integration',provider_account_id:'acct_fake'}}),single:async()=>({data:table==='profiles'?{company_id:'fake-company',role,companies:{name:'FAKE'}}:{id:'saved'},error:write&&saveError?{message:'fail'}:null})};calls.push(table);return q;
 }}};
}
for(const role of ['member','owner','admin']) {
 const d=database(role);let external=0;
 const m=await loadModule('app/api/stripe/connect/route.ts',{...next,'node:crypto':{randomUUID},'@/utils/supabase/server':{createClient:async()=>d.db}},
 {process:{env:{STRIPE_CONNECT_CLIENT_ID:'ca_fake',STRIPE_SECRET_KEY:'fake-only'}},fetch:async()=>{external++;return Response.json({success:true});}});
 const r=await m.DELETE();assert.equal(r.status,role==='member'?403:200);assert.equal(external,role==='member'?0:1);
 const started=await m.GET({url:origin+'/api/stripe/connect',nextUrl:new URL(origin)});
 assert.equal(started.status,role==='member'?403:307);
}
for(const [role,userId,companyId] of [['member','fake-user','fake-company'],['owner','different-user','fake-company'],['admin','fake-user','different-company']]) {
 const d=database(role);let external=0;
 const m=await loadModule('app/api/stripe/connect/callback/route.ts',{...next,'@/utils/supabase/server':{createClient:async()=>d.db}},
 {process:{env:{STRIPE_SECRET_KEY:'fake-only'}},fetch:async()=>{external++;throw Error('must not call');}});
 const r=await m.GET({url:origin+'/api/stripe/connect/callback',nextUrl:new URL(origin+'/?code=fake&state=fake'),cookies:{get:()=>({value:JSON.stringify({state:'fake',userId,companyId})})}});
 assert.ok(r.headers.get('location').includes('stripe=forbidden'));assert.equal(external,0);
}

// Signed fake notifications exercise the real handler; no external payment API.
const secret='fake-local-only';
for(const mode of ['paid','unpaid','wrong-currency','db-error','missing-link','duplicate','no-result']) {
 let calls=0;
 const m=await loadModule('app/api/stripe/webhook/route.ts',{...next,'node:crypto':{createHmac,timingSafeEqual},
 '@/utils/pos-payment':{syncPosPayment:async()=>{throw Error('unexpected POS path');}},
 '@/utils/supabase/admin':{createAdminClient:()=>({rpc:async(name,args)=>{
  calls++;assert.equal(name,'security_apply_invoice_payment');assert.equal(args.p_invoice,'20000000-0000-4000-8000-000000000001');
  return {data:mode==='no-result'?null:mode==='duplicate'?'already_applied':'applied',error:mode==='db-error'?{code:'XX000'}:mode==='missing-link'?{code:'P0002'}:null};
 },from(){throw Error('non-atomic update forbidden');}})}},
 {Buffer,process:{env:{STRIPE_WEBHOOK_SECRET:secret}}});
 const now=Math.floor(Date.now()/1000),payload=JSON.stringify({account:'acct_fake',type:'checkout.session.completed',created:now,data:{object:{id:'cs_fake',mode:'payment',payment_status:mode==='unpaid'?'unpaid':'paid',amount_total:2180,currency:mode==='wrong-currency'?'usd':'jpy',metadata:{invoice_id:'20000000-0000-4000-8000-000000000001'}}}});
 const signed=createHmac('sha256',secret).update(`${now}.${payload}`).digest('hex');
 const r=await m.POST({headers:new Headers({'stripe-signature':`t=${now},v1=${signed}`}),text:async()=>payload});
 assert.equal(r.status,{'paid':200,'unpaid':200,'wrong-currency':400,'db-error':500,'missing-link':503,'duplicate':200,'no-result':500}[mode]);
 assert.equal(calls,['unpaid','wrong-currency'].includes(mode)?0:1);
}

for(const allowed of [false,true]) {
 const d=database('owner');d.db.rpc=async()=>({data:allowed,error:allowed?{message:'unavailable'}:null});
 const m=await loadModule('app/actions/tenants.ts',{'@/utils/supabase/server':{createClient:async()=>d.db},'next/cache':{revalidatePath(){}}});
 await assert.rejects(m.getTenantDetail('foreign-company'),/管理する権限/);
}
console.log('PASS: safe auth redirects; formula-safe standard CSV and rejected risky custom CSV; disabled seed/debug; invitation data minimization; Stripe manager and bound-state checks; atomic webhook success/error/retry behavior; tenant denial before privileged access');
