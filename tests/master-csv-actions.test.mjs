import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';
import * as csv from '../utils/product-csv.ts';
import * as master from '../utils/master-csv.ts';
async function scenario({failRead=false,failWrite=false,empty=false,auth=false}={}) {
    const writes=[],filters=[],paths=[];
    const db={from(table){let payload; const query={
        select(){return query;},eq(key,value){filters.push([table,key,value]);return query;},
        insert(value){payload=value;writes.push([table,value]);return query;},
        then(resolve,reject){const data=payload?(empty?[]:payload.map((_,i)=>({id:String(i)}))):table==='suppliers'?[{id:'s',company_name:'架空仕入先'}]:[{id:'p',product_name:'架空ノート'}]; return Promise.resolve({data,error:(payload?failWrite:failRead)?{code:'42501'}:null}).then(resolve,reject);}
    };return query;}};
    const deps={'@/utils/supabase/server':{createClient:async()=>db},'@/utils/auth':{getCurrentCompanyId:async()=>{if(auth)throw Error('auth');return 'own';}},'next/cache':{revalidatePath:path=>paths.push(path)},'@/utils/product-csv':csv,'@/utils/master-csv':master};
    const context=vm.createContext({console,FormData,File});
    const module=new vm.SourceTextModule(ts.transpileModule(await fs.readFile(new URL('../app/actions/csv.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText,{context});
    await module.link(name=>{const values=deps[name];assert.ok(values,name);return new vm.SyntheticModule(Object.keys(values),function(){for(const[key,value]of Object.entries(values))this.setExport(key,value);},{context});});
    await module.evaluate();return {api:module.namespace,writes,filters,paths};
}
const form=text=>{const data=new FormData();data.set('file',new File([text],'fictional.csv'));return data;};
const customer='会社名,担当者\n架空顧客,"架空担当\n第二行"';
const supplierProduct=price=>`仕入先,商品名,仕入単価,単位,リードタイム\n架空仕入先,架空ノート,${price},箱,0`;
let s=await scenario(); assert.equal((await s.api.importCustomersCsv(form(customer))).count,1);
assert.equal(s.writes[0][1][0].company_id,'own'); assert.equal(s.writes[0][1][0].contact_name,'架空担当\n第二行');
s=await scenario();await s.api.importSuppliersCsv(form('会社名\n架空仕入先'));assert.equal(s.writes[0][1][0].company_id,'own');
s=await scenario();await s.api.importSupplierProductsCsv(form(supplierProduct('500')));
assert.equal(s.writes[0][1][0].company_id,'own');assert.equal(s.writes[0][1][0].unit,'箱');assert.equal(s.writes[0][1][0].lead_time_days,0);
for(const table of ['products','suppliers'])assert.ok(s.filters.some(([t,k,v])=>t===table&&k==='company_id'&&v==='own'));
for(const text of [supplierProduct('abc'),supplierProduct('500')+'\n架空仕入先,架空ノート,abc,箱,0',supplierProduct('500')+'\n不明,架空ノート,500,箱,0']){s=await scenario();await assert.rejects(()=>s.api.importSupplierProductsCsv(form(text)));assert.equal(s.writes.length,0);assert.equal(s.paths.length,0);}
for(const options of [{failRead:true},{auth:true}]){s=await scenario(options);await assert.rejects(()=>s.api.importSupplierProductsCsv(form(supplierProduct('500'))));assert.equal(s.writes.length,0);}
for(const options of [{failWrite:true},{empty:true}]){s=await scenario(options);await assert.rejects(()=>s.api.importCustomersCsv(form(customer)));assert.equal(s.paths.length,0);}
console.log('PASS: real contact/supplier-product actions set tenant; preserve multiline/unit/zero; scoped master lookup; invalid later rows prevent every write; read/auth/save/count failures never report success');
