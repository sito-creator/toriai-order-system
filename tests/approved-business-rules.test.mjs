import assert from 'node:assert/strict';
import * as rules from '../utils/approved-business-rules.ts';
import {loadModule,hooks,nodes,text,database} from './operation-fixture.mjs';

for (const [issue,due,valid] of [['2026-12-17','2026-12-16',false],['2026-12-17','2026-12-17',true],['2026-12-17','2027-01-01',true],['2026-02-29','2026-03-01',false],['2028-02-29','2028-03-01',true],['','2026-12-20',false]]) assert.equal(rules.invoiceDateError(issue,due)===null,valid);
for (const [qty,min,warning] of [[1,3,true],[3,3,false],[4,3,false],[1,null,false],[0,3,false]]) assert.equal(rules.belowMinimum(qty,min),warning);
const order={id:'o',created_at:'2026-12-31T15:00:00Z',order_date:'2026-12-15',delivery_date:'2027-01-05',total_amount:1100,status:'納品済',order_number:'QA',customers:{company_name:'架空'}};
assert.equal(rules.orderAggregationDate(order,'created_at'),'2027-01-01');
assert.equal(rules.orderAggregationDate(order,'order_date'),'2026-12-15');
assert.equal(rules.orderAggregationDate(order,'delivery_date'),'2027-01-05');
assert.equal(rules.orderAggregationDate({...order,delivery_date:null},'delivery_date'),null);

let rpcCalls=0;const paths=[];
const save=await loadModule('app/actions/save-documents.ts',{
 '@/utils/approved-business-rules':rules,'@/utils/auth':{getCurrentCompanyId:async()=>'own'},
 '@/utils/document-number':{documentNumber:p=>p+'-QA'},'next/cache':{revalidatePath:p=>paths.push(p)},
 '@/utils/supabase/server':{createClient:async()=>({rpc:async()=>{rpcCalls++;return {data:null,error:{code:'23505'}}}})},
});
const form=new FormData();for(const[k,v]of Object.entries({customer_id:'own',issue_date:'2026-12-17',due_date:'2026-12-16',purchase_number:'QA',lines:JSON.stringify([{product_name:'架空',quantity:1,unit_price:100,tax_rate:10}])}))form.set(k,v);
assert.match((await save.createInvoice(form)).error,/請求日以降/);assert.equal(rpcCalls,0);assert.equal(paths.length,0);
assert.match((await save.createPurchase(form)).error,/同じ仕入先/);assert.equal(rpcCalls,1);assert.equal(paths.length,0);

// The real line editor warns below the minimum, but keeps the entered quantity in its submitted JSON.
let h=hooks();let component=await loadModule('app/(dashboard)/purchases/new/purchase-lines-form.tsx',{
 react:{...h.react,useContext:()=>({supplierId:'s'})},'@/utils/approved-business-rules':rules,'@/app/components/purchase-supplier':{PurchaseSupplierContext:{}}
});
function lines(){h.reset();return component.default({supplierProducts:[{id:'sp',supplier_id:'s',supplier_product_name:'架空',min_order_qty:3,purchase_price:500,tax_rate:10,unit:'箱'}]})}
let tree=lines();nodes(tree,n=>n.type==='button'&&text(n).includes('明細を追加'))[0].props.onClick();tree=lines();nodes(tree,n=>n.type==='select')[0].props.onChange({target:{value:'sp'}});tree=lines();assert.match(text(tree),/最小発注数（3）未満/);assert.equal(JSON.parse(nodes(tree,n=>n.props.name==='lines')[0].props.value)[0].quantity,1);assert.equal(nodes(tree,n=>n.type==='button'&&n.props.disabled).length,0);

// Render and interact with the actual dashboard: default order date, switch to delivery/registration dates.
h=hooks();component=await loadModule('app/(dashboard)/dashboard/dashboard-client.tsx',{react:{...h.react,useMemo:fn=>fn()},'@/utils/approved-business-rules':rules},{Date:class extends Date{constructor(...args){super(...(args.length?args:['2026-12-17T03:00:00Z']))}}});
function dashboard(){h.reset();return component.default({orders:[order],purchases:[],invoices:[],customerCount:1,productCount:1})}
tree=dashboard();assert.equal(nodes(tree,n=>n.type==='select')[0].props.value,'order_date');assert.match(text(tree),/QA/);
for(const basis of ['delivery_date','created_at']){nodes(tree,n=>n.type==='select')[0].props.onChange({target:{value:basis}});tree=dashboard();assert.ok(!text(tree).includes('QA'),'January order must not count in December for '+basis);}
nodes(tree,n=>n.type==='select')[0].props.onChange({target:{value:'order_date'}});tree=dashboard();assert.match(text(tree),/QA/);
nodes(tree,n=>n.type==='button'&&text(n)==='全期間')[0].props.onClick();tree=dashboard();assert.match(text(tree),/QA/);
for(const basis of ['delivery_date','created_at']){nodes(tree,n=>n.type==='select')[0].props.onChange({target:{value:basis}});tree=dashboard();assert.equal(nodes(tree,n=>n.type==='select')[0].props.value,basis);assert.match(text(tree),/QA/);}

// Frozen recipient overrides a changed master, and unknown historical recipients are not fabricated.
for(const [snapshot,status,expected]of [[{company_name:'発行時の架空会社',address:'旧住所'},'送付済','発行時の架空会社'],[null,'送付済','変更後の会社'],[null,'下書き','変更後の会社']]){
 const d=database({rows:{quotes:[{id:'q',status,customer_snapshot:snapshot,customers:{company_name:'変更後の会社'},created_at:'2026-12-17'}],quote_lines:[]}});
 const PrintMarker=()=>null;const page=await loadModule('app/(dashboard)/quotes/[id]/page.tsx',{...d.deps,'./print-button':{default:PrintMarker}});tree=await page.default({params:Promise.resolve({id:'q'})});assert.match(text(tree),new RegExp(expected));assert.equal(nodes(tree,n=>n.type===PrintMarker).length,1);if(snapshot)assert.ok(!text(tree).includes('変更後の会社'));assert.equal(text(tree).includes('現在の顧客情報を使用'), !snapshot);
}
const ListMarker=()=>null;const listingDb=database({rows:{quotes:[{id:'q',status:'送付済',customer_snapshot:{company_name:'発行時の会社'},customers:{company_name:'変更後'}},{id:'legacy',status:'送付済',customer_snapshot:null,customers:{company_name:'現社名'}}]}});
const listing=await loadModule('app/(dashboard)/quotes/page.tsx',{...listingDb.deps,'@/app/components/quotes-table':{default:ListMarker},'@/app/components/status-filter':{default:()=>null}});tree=await listing.default({searchParams:Promise.resolve({})});assert.equal(nodes(tree,n=>n.type===ListMarker)[0].props.quotes[0].customer_name,'発行時の会社');
const legacy=nodes(tree,n=>n.type===ListMarker)[0].props.quotes[1];
assert.equal(legacy.customer_name,'現社名');assert.equal(legacy.usesCurrentCustomer,true);
console.log('PASS: invoice date ordering/calendar validation before RPC; duplicate purchase failure; minimum warning retains quantity; dashboard basis switch; frozen/unknown quote recipient rendering');
