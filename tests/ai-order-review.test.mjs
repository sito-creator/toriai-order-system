import assert from 'node:assert/strict';
import {loadModule,hooks,nodes,text} from './operation-fixture.mjs';
const review=await loadModule('utils/ai-order-review.ts');
const customers=[{id:'a',company_name:'株式会社架空A'},{id:'b',company_name:'無関係な会社'}];
assert.equal(review.suggestedCustomer('株式会社',customers),'');assert.equal(review.suggestedCustomer('架空',customers),'');
assert.equal(review.suggestedCustomer('架空A',customers),'a');assert.equal(review.suggestedCustomer('架空A',[...customers,{id:'c',company_name:'有限会社架空A'}]),'');
const parsed=review.parsedOrder({customer_name:'架空A',order_date:'2026-12-17',delivery_date:null,total_amount:550,confidence:95,items:[{name:'架空商品',quantity:1,unit_price:500,amount:999}]});
assert.equal(review.reviewLines(parsed,[])[0].tax_rate,-1);assert.equal(review.reviewLines(parsed,[])[0].amount,500);
assert.throws(()=>review.parsedOrder({...parsed,items:[{name:'x',quantity:0,unit_price:1}]}));
const h=hooks(),Marker=()=>null;let calls=0,writes=0;
const page=await loadModule('app/(dashboard)/ai-import/import-client.tsx',{
 react:h.react,'@/app/components/save-form':{default:Marker},'../orders/new/order-lines-form':{default:Marker},
 '@/utils/business-date':{japanDate:()=> '2026-12-17'},'@/utils/ai-order-review':review,
 './actions':{parseOrderDocument:async()=>{if(++calls===1)return parsed;throw Error('Injected parse failure');},registerParsedOrderToDB:async()=>{writes++;return {id:'saved'};}}
});
const render=()=>{h.reset();return page.default({customers,products:[]});};
const button=(tree,label)=>nodes(tree,n=>n.type==='button'&&text(n)===label)[0];
let tree=render();nodes(tree,n=>n.type==='textarea')[0].props.onChange({target:{value:'Aの注文'}});tree=render();await button(tree,'AI解析をスタート').props.onClick();tree=render();
const oldForm=nodes(tree,n=>n.type===Marker&&n.props.action)[0];assert.ok(oldForm);
nodes(tree,n=>n.type==='textarea')[0].props.onChange({target:{value:'Bの注文'}});tree=render();assert.equal(nodes(tree,n=>n.type===Marker&&n.props.action).length,0);
assert.ok((await oldForm.props.action(new FormData())).error);assert.equal(writes,0);
await button(tree,'AI解析をスタート').props.onClick();tree=render();assert.equal(nodes(tree,n=>n.props.role==='alert').length,1);assert.equal(nodes(tree,n=>n.type===Marker&&n.props.action).length,0);
console.log('PASS: empty/ambiguous/partial customer names never auto-selected; tax review required for unknown products; edit/reparse failure removes prior result; even stale form closure cannot register it');
