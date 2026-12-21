import assert from 'node:assert/strict';
import test from 'node:test';
import {loadModule,database} from './operation-fixture.mjs';
import * as csv from '../utils/product-csv.ts';
import * as master from '../utils/master-csv.ts';

test('supplier edits reject whitespace and invalid email before writing and never claim failed updates succeeded',async()=>{
 for(const action of ['createSupplier','updateSupplier'])for(const company_name of ['', '   ', '\t\n'.replaceAll('\\t','\t').replaceAll('\\n','\n'), '　　']){
  const d=database();const m=await loadModule('app/actions/suppliers.ts',d.deps);
  const f=new FormData();f.set('company_name',company_name);
  const result=await(action==='createSupplier'?m[action](f):m[action]('supplier',f));
  assert.ok(result.error);assert.equal(d.writes.length,0);assert.equal(d.paths.length,0);
 }
 for(const options of [{},{fail:true},{noRow:true},{auth:true}]){
  const d=database(options);const m=await loadModule('app/actions/suppliers.ts',d.deps);
  const f=new FormData();f.set('company_name',' 架空仕入先 ');f.set('email',' qa@example.com ');f.set('department',' QA部門 ');
  const result=await m.updateSupplier('supplier',f);
  if(Object.keys(options).length){assert.ok(result.error);assert.equal(d.paths.length,0)}
  else{
   assert.equal(result.id,'saved');assert.equal(d.writes[0].payload.company_name,'架空仕入先');assert.equal(d.writes[0].payload.email,'qa@example.com');assert.equal(d.writes[0].payload.department,'QA部門');
   assert.ok(d.filters.some(([,k,v])=>k==='company_id'&&v==='own'));assert.ok(d.filters.some(([,k,v])=>k==='id'&&v==='supplier'));
  }
 }
 const d=database();const m=await loadModule('app/actions/suppliers.ts',d.deps);const f=new FormData();f.set('company_name','架空仕入先');f.set('email','not-an-email');assert.ok((await m.updateSupplier('supplier',f)).error);assert.equal(d.writes.length,0);
});

test('an invalid email in any customer/supplier CSV row prevents the whole INSERT and names the row',async()=>{
 for(const action of ['importCustomersCsv','importSuppliersCsv']){
  const d=database();const m=await loadModule('app/actions/csv.ts',{...d.deps,'@/utils/product-csv':csv,'@/utils/master-csv':master});
  const f=new FormData();f.set('file',new File(['会社名,メールアドレス\n架空正常, qa@example.com \n架空不正,not-an-email'],'qa-invalid.csv'));
  await assert.rejects(()=>m[action](f),/3行目.*メールアドレス/);assert.equal(d.writes.length,0);assert.equal(d.paths.length,0);
 }
 for(const kind of ['customers','suppliers']){
  const rows=master.contactCsvRows([['会社名','email'],['架空空欄',''],['架空正常',' qa+test@example.com ']],'own',kind);
  assert.equal(rows[0].email,null);assert.equal(rows[1].email,'qa+test@example.com');
 }
});

test('the retired dedupe GET cannot mutate customer data or claim a successful deletion',async()=>{
 let accessed=false;
 const m=await loadModule('app/api/dedupe/route.ts',{'@/utils/supabase/server':{createClient:async()=>{accessed=true;throw Error('No database access allowed')}}});
 const r=await m.GET();assert.equal(r.status,410);const data=await r.json();assert.equal(data.success,false);assert.equal(data.deletedCount,0);assert.ok(data.error);assert.equal(accessed,false);
});
