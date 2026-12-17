import assert from 'node:assert/strict';import {PGlite} from '@electric-sql/pglite';
import {loadModule,nodes,text,database} from './operation-fixture.mjs';
import * as prices from '../utils/product-price.ts';import * as dates from '../utils/business-date.ts';import * as numbering from '../utils/document-number.ts';import {catalogPage} from '../utils/pos-catalog.ts';
const Marker=()=>null;
for(const mode of ['constraint','missing','success','unconfirmed']){
    const calls=[],paths=[];const db={from(){let deleting=false;const q={select(){return q;},eq(k,v){calls.push([k,v]);return q;},delete(){deleting=true;return q;},single:async()=>({data:{id:'p',product_name:'架空商品',standard_price:100},error:null}),maybeSingle:async()=>({data:mode==='missing'?null:{id:'p'},error:mode==='constraint'?{code:'23503'}:null})};return q;}};
    const m=await loadModule('app/(dashboard)/products/[id]/page.tsx',{'@/utils/product-price':prices,'@/utils/supabase/server':{createClient:async()=>db},'@/utils/auth':{getCurrentCompanyId:async()=> 'own'},'next/navigation':{notFound(){throw Error('notfound');},redirect:p=>{throw Error('redirect:'+p);}},'next/cache':{revalidatePath:p=>paths.push(p)},'@/app/actions/products':{updateProduct:async()=>{}},'@/app/components/delete-master-button':{default:Marker},'../new/product-form':{default:()=>null},'../catalog-section':{default:()=>null}});
    const tree=await m.default({params:Promise.resolve({id:'p'}),searchParams:Promise.resolve({error:'削除できません'})});assert.ok(text(tree).includes('削除できません'));
    const button=nodes(tree,n=>n.type===Marker)[0],form=new FormData();if(mode!=='unconfirmed')form.set('confirm_delete','p');
    await assert.rejects(()=>button.props.action(form),mode==='success'?/redirect:\/products$/:/redirect:.*error=/);
    assert.equal(paths.length,mode==='success'?2:0);
    if(mode!=='unconfirmed')assert.ok(calls.some(([key,value])=>key==='company_id'&&value==='own'));
}
const quoteDb={from(table){const q={select(){return q;},eq(){return q;},single:async()=>({data:{id:'q',total_amount:550},error:null}),then(resolve,reject){return Promise.resolve({data:null,error:table==='quote_lines'?{code:'42501'}:null}).then(resolve,reject);}};return q;}};
let m=await loadModule('app/(dashboard)/quotes/[id]/page.tsx',{'@/utils/supabase/server':{createClient:async()=>quoteDb},'next/navigation':{notFound(){throw Error('notfound');}}});
let tree=await m.default({params:Promise.resolve({id:'q'})});assert.ok(text(tree).includes('見積明細を読み込めませんでした'));assert.ok(!text(tree).includes('明細行はまだ登録されていません'));assert.equal(nodes(tree,n=>n.type==='button').length,0);
const d=database();const originalFrom=d.db.from;d.db.from=table=>{assert.notEqual(table,'orders','number generation must not depend on row count');return originalFrom(table);};
m=await loadModule('app/(dashboard)/orders/new/page.tsx',{...d.deps,'@/utils/business-date':dates,'@/utils/document-number':numbering,'@/app/components/order-save-form':{default:Marker},'./order-lines-form':{default:Marker}});
const numbers=[];for(let i=0;i<2;i++){tree=await m.default();numbers.push(nodes(tree,n=>n.props.name==='order_number')[0].props.defaultValue);}assert.notEqual(numbers[0],numbers[1]);assert.match(numbers[0],/^ORD-\d{4}-[A-F0-9]{32}$/);
const db=new PGlite();await db.exec("create table products(code text);insert into products values('QA_CODE_29'),('QAXCODEX29');");
const search=catalogPage(new URLSearchParams({q:'QA_CODE_29'})).search;assert.equal(search,'QA\\_CODE\\_29');const result=await db.query('select code from products where code ilike $1',['%'+search+'%']);assert.deepEqual(result.rows,[{code:'QA_CODE_29'}]);await db.close();
console.log('PASS: actual product delete action confirms/validates affected row/errors and tenant; quote line error stops document/print; actual order page generates independent numbers; underscore search matches only literal code');
