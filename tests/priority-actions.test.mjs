import assert from 'node:assert/strict';
import {loadModule} from './operation-fixture.mjs';
const review=await loadModule('utils/ai-order-review.ts');
const id='00000000-0000-0000-0000-000000000004';
let calls=[],paths=[],failure=null,auth=false;
const deps={
 '@/utils/auth':{getCurrentCompanyId:async()=>{if(auth)throw Error('auth');return 'own';}},
 '@/utils/supabase/server':{createClient:async()=>({rpc:async(name,args)=>{calls.push({name,args});return {data:failure?null:(name==='delete_business_documents'?args.p_ids.length:id),error:failure};}})},
 'next/cache':{revalidatePath:p=>paths.push(p)},
 '@/utils/document-number':{documentNumber:()=> 'ORD-UNIQUE'},'@/utils/ai-order-review':review
};
const ai=await loadModule('app/(dashboard)/ai-import/actions.ts',deps);
const form=new FormData();for(const[k,v]of Object.entries({review_confirmed:'on',customer_id:id,order_date:'2026-12-17',ai_confidence:'95',lines:JSON.stringify([{product_name:'架空',quantity:1,unit_price:500,tax_rate:10}])}))form.set(k,v);
assert.equal((await ai.registerParsedOrderToDB(form)).id,id);assert.equal(calls[0].name,'save_ai_order_with_lines');assert.equal(calls[0].args.p_lines.length,1);assert.equal(calls[0].args.p_header.customer_id,id);assert.ok(!('company_id'in calls[0].args.p_header));
calls=[];form.set('review_confirmed','');assert.ok((await ai.registerParsedOrderToDB(form)).error);assert.equal(calls.length,0);form.set('review_confirmed','on');
form.set('lines',JSON.stringify([{product_name:'架空',quantity:1,unit_price:500,tax_rate:-1}]));assert.ok((await ai.registerParsedOrderToDB(form)).error);assert.equal(calls.length,0);
const edit=await loadModule('app/actions/customer-edit.ts',deps),customerForm=new FormData();customerForm.set('company_name','架空顧客');
failure={code:'40001'};paths=[];assert.match((await edit.updateCustomerDetails(id,0,customerForm)).error,/他の画面/);assert.equal(paths.length,0);
calls=[];assert.ok((await edit.updateCustomerDetails(id,undefined,customerForm)).error);assert.equal(calls.length,0);
failure=null;assert.equal((await edit.updateCustomerDetails(id,0,customerForm)).id,id);assert.equal(calls[0].args.p_version,0);
const bulk=await loadModule('app/actions/bulk-delete.ts',deps);calls=[];await bulk.bulkDeleteOrders([id]);assert.equal(calls[0].name,'delete_business_documents');assert.equal(calls[0].args.p_kind,'orders');
calls=[];await assert.rejects(bulk.bulkDeleteOrders([id,id]));assert.equal(calls.length,0);
failure={code:'42501'};paths=[];await assert.rejects(bulk.bulkDeleteQuotes([id]));assert.equal(paths.length,0);
auth=true;calls=[];assert.ok((await edit.updateCustomerDetails(id,0,customerForm)).error);assert.equal(calls.length,0);
console.log('PASS: confirmed AI lines use one RPC; unconfirmed tax/review blocked; stale customer version visible without revalidation; deletion uses atomic RPC and rejects invalid ids/errors');
