import assert from 'node:assert/strict';
import { loadModule, database, nodes, text } from './operation-fixture.mjs';
import * as prices from '../utils/product-price.ts';
import * as purchaseStatus from '../utils/purchase-status.ts';
import * as dates from '../utils/business-date.ts';
import { productInput } from '../utils/product-input.ts';
const Marker=()=>null;
for(const unit of ['冊','袋','箱','独自単位','個',null]) {
    const d=database({rows:{products:[{id:'p',product_name:'架空商品',standard_price:500,unit}]}});
    const m=await loadModule('app/(dashboard)/products/[id]/page.tsx',{...d.deps,'@/utils/product-price':prices,'@/app/actions/products':{updateProduct:async()=>{}},'../new/product-form':{default:Marker},'../catalog-section':{default:Marker}});
    const tree=await m.default({params:Promise.resolve({id:'p'})});
    const select=nodes(tree,n=>n.type==='select'&&n.props.name==='unit')[0];
    const options=nodes(select,n=>n.type==='option').map(n=>n.props.value);
    assert.ok(options.includes(select.props.defaultValue));assert.equal(select.props.defaultValue,unit||'個');assert.equal(options.length,new Set(options).size);
    const form=new FormData();form.set('product_name','架空商品の別項目編集');form.set('standard_price','500');form.set('tax_rate','10');form.set('unit',select.props.defaultValue);
    assert.equal(productInput(form,'own').unit,unit||'個');
}
let d=database({rows:{purchases:[{id:'p',purchase_number:'QA',status:'承認待ち',department:'架空資材部',notes:'事前連絡\n改行保持'}],purchase_lines:[]}});
let m=await loadModule('app/(dashboard)/purchases/[id]/page.tsx',{...d.deps,'@/utils/purchase-status':purchaseStatus,'@/app/actions/purchases':{updatePurchaseStatus:async()=>{}}});
let tree=await m.default({params:Promise.resolve({id:'p'})});assert.ok(text(tree).includes('架空資材部'));assert.ok(text(tree).includes('事前連絡\n改行保持'));
d=database();m=await loadModule('app/(dashboard)/purchases/new/page.tsx',{...d.deps,'@/app/components/purchase-supplier':{PurchaseSupplierProvider:Marker,PurchaseSupplierSelect:Marker},'@/app/components/save-form':{default:Marker},'@/app/actions/save-documents':{createPurchase:async()=>{}},'./purchase-lines-form':{default:Marker},'@/utils/business-date':{japanDate:()=>dates.japanDate(new Date('2026-12-15T15:30:00Z'))}});
tree=await m.default();assert.equal(nodes(tree,n=>n.props.name==='purchase_date')[0].props.defaultValue,'2026-12-16');
console.log('PASS: existing/custom product units remain selected and survive payload parsing; purchase notes/department displayed; early JST purchase date');
