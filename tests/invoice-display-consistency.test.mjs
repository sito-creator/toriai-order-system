import assert from 'node:assert/strict';
import test from 'node:test';
import {loadModule,database,hooks,nodes,text} from './operation-fixture.mjs';
import * as dates from '../utils/business-date.ts';
import * as accounting from '../utils/accounting-status.ts';
const Marker=()=>null;
test('manual and calendar overdue statuses use the same payments count and row display',async()=>{
 const rows=[{id:'calendar',status:'発行済',due_date:'2000-01-01',total_amount:135},{id:'manual',status:'期日超過',due_date:'2099-12-31',total_amount:2200},{id:'draft',status:'下書き',due_date:'2000-01-01',total_amount:999},{id:'paid',status:'入金済',due_date:'2000-01-01',total_amount:500}];
 assert.equal(dates.invoiceDisplayStatus(rows[0]),'期日超過');assert.equal(dates.invoiceDisplayStatus(rows[1]),'期日超過');assert.equal(dates.invoiceDisplayStatus(rows[2]),'下書き');assert.equal(dates.invoiceDisplayStatus(rows[3]),'入金済');
 const d=database({rows:{invoices:rows}});
 const page=await loadModule('app/(dashboard)/payments/page.tsx',{...d.deps,'@/utils/business-date':dates,'@/utils/accounting-status':accounting,'./bank-csv-import':{default:()=>null},'@/app/components/payments-table':{UnpaidTable:Marker,PaidTable:()=>null},'./payment-actions':{markPaymentPaid:async()=>{},markPaymentUnpaid:async()=>{}}});
 const tree=await page.default();const cards=nodes(tree,n=>n.type==='div'&&text(n).includes('期日超過')&&text(n).includes('¥2,335'));
 assert.ok(cards.length);const unpaid=nodes(tree,n=>n.type===Marker)[0].props.invoices;assert.equal(unpaid.length,2);
 const h=hooks();const table=await loadModule('app/components/payments-table.tsx',{react:h.react,'@/utils/business-date':dates,'@/app/components/bulk-delete-table':{default:Marker},'@/app/actions/bulk-delete':{bulkDeletePaymentInvoices:async()=>{}}});
 const body=table.UnpaidTable({invoices:unpaid,markAsPaidAction:async()=>{}}).props.children({selectedIds:new Set(),toggleId(){},isAllSelected:false,toggleAll(){}});
 assert.equal(nodes(body,n=>n.type==='span'&&text(n).includes('期日超過')).length,2);
});

test('status update renders the derived overdue state immediately and follows new server props',async()=>{
 const h=hooks();const writes=[];
 const m=await loadModule('app/(dashboard)/components/status-changer.tsx',{react:h.react,'next/navigation':{useRouter:()=>({refresh(){}})},'@/utils/business-date':dates},{setTimeout:()=>0,fetch:async(url,opts)=>(writes.push(JSON.parse(opts.body)),{ok:true})});
 const props={id:'invoice',type:'invoice',currentStatus:'期日超過',dueDate:'2000-01-01',statuses:['下書き','発行済','期日超過','入金済'].map(label=>({label,color:''}))};
 const render=()=>{h.reset();return m.default(props)};
 let tree=render();nodes(tree,n=>n.type==='button')[0].props.onClick();tree=render();
 await nodes(tree,n=>n.type==='button'&&text(n)==='発行済')[0].props.onClick();await h.flush();tree=render();
 assert.equal(writes[0].status,'発行済');assert.match(text(nodes(tree,n=>n.type==='button')[0]),/期日超過/);
 props.currentStatus='入金済';tree=render();assert.match(text(nodes(tree,n=>n.type==='button')[0]),/入金済/);
});
