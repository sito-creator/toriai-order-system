import assert from 'node:assert/strict';
import test from 'node:test';
import {loadModule} from './operation-fixture.mjs';
import * as inputs from '../utils/product-input.ts';
import {productEditSnapshot,readProductEditSnapshot} from '../utils/product-edit-snapshot.ts';

const id='00000000-0000-0000-0000-000000000005';
const initial={id,company_id:'own',product_code:null,product_name:'架空商品',standard_price:100,price:100,unit:'台',tax_rate:10,is_active:false,category:null};
function edit(snapshot,price,unit='台'){
 const form=new FormData();
 for(const [key,value]of Object.entries({product_name:'架空商品',standard_price:String(price),unit,tax_rate:'10',expected_product:snapshot}))form.set(key,value);
 return form;
}
test('an actual product update rejects a stale editor atomically without reverting the first price',async()=>{
 let current={...initial};const paths=[],applied=[];
 const db={from(table){assert.equal(table,'products');let payload;const filters=[];
  const q={update(value){payload=value;return q},eq(k,v){filters.push([k,v]);return q},is(k,v){filters.push([k,v]);return q},select(){return q},async maybeSingle(){
   if(!filters.every(([k,v])=>current[k]===v))return {data:null,error:null};
   current={...current,...payload};applied.push(payload);return {data:{id},error:null};
  }};return q;
 }};
 const m=await loadModule('app/actions/products.ts',{'@/utils/product-input':inputs,'@/utils/auth':{getCurrentCompanyId:async()=>'own'},'@/utils/supabase/server':{createClient:async()=>db},'next/cache':{revalidatePath:path=>paths.push(path)}});
 const old=productEditSnapshot(current);
 assert.equal((await m.updateProduct(id,edit(old,101))).id,id);
 const count=paths.length;
 const stale=await m.updateProduct(id,edit(old,100,'個'));
 assert.match(stale.error,/他の画面/);assert.equal(stale.id,undefined);
 assert.equal(current.standard_price,101);assert.equal(current.price,101);assert.equal(current.unit,'台');
 assert.equal(paths.length,count);assert.equal(applied.length,1);
 assert.equal((await m.updateProduct(id,edit(productEditSnapshot(current),101,'個'))).id,id);
 assert.equal(current.unit,'個');assert.equal(current.standard_price,101);
 const foreign=edit(productEditSnapshot(current),200);current.company_id='other';
 assert.ok((await m.updateProduct(id,foreign)).error);assert.equal(current.standard_price,101);
});

test('missing or invalid editor snapshots never reach an update',async()=>{
 let writes=0;
 const m=await loadModule('app/actions/products.ts',{'@/utils/product-input':inputs,'@/utils/auth':{getCurrentCompanyId:async()=>'own'},'@/utils/supabase/server':{createClient:async()=>{writes++;throw Error('must not access database')}},'next/cache':{revalidatePath(){throw Error('must not revalidate')}}});
 for(const value of ['', 'null','[]','{}', JSON.stringify({...initial,company_id:'other'}),JSON.stringify({product_name:{bad:true},standard_price:1,unit:'台',tax_rate:10,is_active:true})])assert.ok((await m.updateProduct(id,edit(value,101))).error);
 assert.equal(writes,0);
 assert.equal(readProductEditSnapshot(productEditSnapshot(initial)).product_code,null);
});
