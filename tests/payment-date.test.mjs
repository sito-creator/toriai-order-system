import assert from 'node:assert/strict';
import { paymentDate } from '../utils/payment-date.ts';
import { buildJournalCsv } from '../utils/journal-csv.ts';
import * as paymentDates from '../utils/payment-date.ts';
import * as bank from '../utils/bank-matching.ts';
import * as accounting from '../utils/accounting-status.ts';
import * as purchase from '../utils/purchase-status.ts';
import * as businessDates from '../utils/business-date.ts';
import { loadModule, database, nodes, text, hooks } from './operation-fixture.mjs';
for (const input of ['2026-12-9','2026/12/09','20261209']) assert.equal(paymentDate(input),'2026-12-09');
for (const input of ['',null,'2026-02-30','2026/13/01','12/09/2026','2026-12-09abc','0000-01-01']) assert.throws(()=>paymentDate(input));
const deps={'@/utils/payment-date':paymentDates,'@/utils/bank-matching':bank,'@/utils/accounting-status':accounting};
let d=database(),m=await loadModule('app/(dashboard)/payments/payment-actions.ts',{...d.deps,...deps});
await m.markInvoiceAsPaid('invoice','2026/12/09');assert.equal(d.writes[0].payload.payment_date,'2026-12-09');assert.ok(d.filters.some(([,key,value])=>key==='company_id'&&value==='own'));assert.ok(d.paths.includes('/journal'));
d=database();m=await loadModule('app/(dashboard)/payments/payment-actions.ts',{...d.deps,...deps});await m.markInvoiceAsUnpaid('invoice');assert.equal(d.writes[0].payload.payment_date,null);assert.ok(d.filters.some(([,key,value])=>key==='status'&&value==='入金済'));
for(const options of [{fail:true},{noRow:true},{auth:true}])for(const action of ['markInvoiceAsPaid','markInvoiceAsUnpaid']){d=database(options);m=await loadModule('app/(dashboard)/payments/payment-actions.ts',{...d.deps,...deps});await assert.rejects(()=>m[action]('invoice','2026-12-09'));assert.equal(d.paths.length,0);}
d=database();m=await loadModule('app/(dashboard)/payments/payment-actions.ts',{...d.deps,...deps});await assert.rejects(()=>m.markInvoiceAsPaid('invoice','2026-02-30'));assert.equal(d.writes.length,0);
await assert.rejects(()=>m.reconcileBankRows([{invoiceId:'a',amount:100,date:'2026-12-09'},{invoiceId:'b',amount:100,date:''}]));assert.equal(d.writes.length,0);

const Marker=()=>null;
d=database({rows:{invoices:[{id:'known',status:'入金済',issue_date:'2026-12-01',payment_date:'2026-12-09',total_amount:1100},{id:'legacy',status:'入金済',issue_date:'2026-12-01',payment_date:null,total_amount:550}]}});
m=await loadModule('app/(dashboard)/journal/page.tsx',{...d.deps,'@/utils/purchase-status':purchase,'@/utils/accounting-status':accounting,'./journal-table':{default:Marker}});
let tree=await m.default();const entries=nodes(tree,n=>n.type===Marker)[0].props.entries;
assert.equal(entries.find(e=>e.id==='inv-pay-known').date,'2026-12-09');assert.equal(entries.find(e=>e.id==='inv-sale-known').date,'2026-12-01');assert.equal(entries.find(e=>e.id==='inv-pay-legacy').date,'');assert.ok(text(tree).includes('入金日が未記録'));
assert.throws(()=>buildJournalCsv(entries),/未記録/);assert.ok(new TextDecoder().decode(buildJournalCsv(entries.filter(e=>e.date)).bytes).includes('2026-12-09'));
d=database();m=await loadModule('utils/document-status.ts',{...d.deps,'@/utils/purchase-status':purchase});assert.equal((await m.changeDocumentStatus('invoice','id','入金済')).code,400);assert.equal(d.writes.length,0);

// The actual payment form must show a save error and keep the selected date.
const h=hooks();m=await loadModule('app/components/payments-table.tsx',{'react':h.react,'@/utils/business-date':businessDates,'@/app/components/bulk-delete-table':{default:Marker},'@/app/actions/bulk-delete':{bulkDeletePaymentInvoices:async()=>{}}});
tree=m.UnpaidTable({invoices:[{id:'i',total_amount:100,status:'発行済'}],markAsPaidAction:async()=>{throw Error('write denied');}});
const rowTree=tree.props.children({selectedIds:new Set(),toggleId(){},isAllSelected:false,toggleAll(){}});
const formNode=nodes(rowTree,n=>typeof n.type==='function'&&n.type.name==='PaymentSaveForm')[0];
function render(){h.reset();return formNode.type(formNode.props);}
tree=render();nodes(tree,n=>n.props.name==='payment_date')[0].props.onChange({target:{value:'2026-12-09'}});tree=render();const form=new FormData();form.set('payment_date','2026-12-09');tree.props.action(form);await h.flush();tree=render();assert.ok(nodes(tree,n=>n.props.role==='alert').length);assert.equal(nodes(tree,n=>n.props.name==='payment_date')[0].props.value,'2026-12-09');
console.log('PASS: payment dates validated, manual save/cancel tenant and errors, bank invalid later date blocks writes, journal separates invoice/payment dates and blocks unknown-date export, real form retains date on failure');
