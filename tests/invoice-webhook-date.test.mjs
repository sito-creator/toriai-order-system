import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import * as dates from '../utils/business-date.ts';
import { loadModule } from './operation-fixture.mjs';
const eventDate=Date.parse('2026-12-08T15:30:00Z')/1000;
async function scenario({created=eventDate,paid='paid',missingLink=false,failInvoice=false}={}) {
    const writes=[],filters=[];
    const db={from(table){const query={update(payload){writes.push({table,payload});return query;},eq(k,v){filters.push([table,k,v]);return query;},select(){return query;},maybeSingle:async()=>({data:missingLink?null:{invoice_id:'i',company_id:'own'},error:null}),then(resolve,reject){return Promise.resolve({error:failInvoice?{code:'42501'}:null}).then(resolve,reject);}};return query;}};
    const mod=await loadModule('app/api/stripe/webhook/route.ts',{'node:crypto':crypto,'next/server':{NextResponse:{json:Response.json}},'@/utils/supabase/admin':{createAdminClient:()=>db},'@/utils/pos-payment':{syncPosPayment:async()=>{throw Error('unexpected POS path');}},'@/utils/business-date':dates},{Buffer,process:{env:{STRIPE_WEBHOOK_SECRET:'fictional-test-secret'}}});
    const payload=JSON.stringify({type:'checkout.session.completed',created,account:'acct_fixture',data:{object:{id:'cs_fixture',payment_status:paid,metadata:{invoice_id:'i'}}}});
    const timestamp=Math.floor(Date.now()/1000),sig=crypto.createHmac('sha256','fictional-test-secret').update(`${timestamp}.${payload}`).digest('hex');
    const response=await mod.POST({headers:{get:()=>`t=${timestamp},v1=${sig}`},text:async()=>payload});
    return {response,writes,filters};
}
let s=await scenario();assert.equal(s.response.status,200);assert.equal(s.writes.find(w=>w.table==='invoices').payload.payment_date,'2026-12-09');assert.equal(s.writes[0].payload.paid_at,'2026-12-08T15:30:00.000Z');assert.ok(s.filters.some(([table,k,v])=>table==='invoices'&&k==='company_id'&&v==='own'));
s=await scenario({created:null});assert.equal(s.response.status,400);assert.equal(s.writes.length,0);
s=await scenario({paid:'unpaid'});assert.equal(s.writes.length,0);
s=await scenario({missingLink:true});assert.equal(s.response.status,409);assert.ok(!s.writes.some(w=>w.table==='invoices'));
s=await scenario({failInvoice:true});assert.equal(s.response.status,500);
console.log('PASS: signed fixture webhook stores completion date in JST, not retry time; validates paid state/time/link/company and returns retryable save failure; no external Stripe calls');
