import assert from 'node:assert/strict';
import test from 'node:test';
import Encoding from 'encoding-japanese';
import {loadModule, nodes, text, hooks} from './operation-fixture.mjs';
import * as csv from '../utils/product-csv.ts';
import * as matching from '../utils/bank-matching.ts';
import * as dates from '../utils/payment-date.ts';
import * as columns from '../utils/bank-columns.ts';

const header = '日付,出金額,入金額,摘要';
const contents = header + '\n2026-12-09,550,,架空出金\n2026-12-09,,1650,架空入金';
const bytes = s => new TextEncoder().encode(s).buffer;
function deferredFile() {
    let resolve, reject;
    const promise = new Promise((a,b) => {resolve=a; reject=b;});
    return {file: {arrayBuffer: () => promise}, resolve: s => resolve(bytes(s)), reject};
}
async function fixture(invoices = [], reconcile) {
    const h = hooks(), writes = [];
    let unpaid = invoices;
    const mod = await loadModule(process.env.QA_BANK_SOURCE || 'app/(dashboard)/payments/bank-csv-import.tsx', {
        react: h.react, '@/utils/product-csv': csv, '@/utils/bank-matching': matching,
        '@/utils/payment-date': dates, '@/utils/bank-columns': columns,
        './payment-actions': {reconcileBankRows: async rows => {
            writes.push(rows);
            if (reconcile) return reconcile(rows, () => {unpaid=[];});
            return {success:rows.length,failed:0};
        }},
    }, {Error});
    const render = () => {h.reset(); return mod.default({unpaidInvoices:unpaid});};
    const open = () => {nodes(render(), n=>n.type==='button')[0].props.onClick();};
    const read = file => nodes(render(),n=>n.props.type==='file')[0].props.onChange({target:{files:[file],value:'file'}});
    const close = () => nodes(render(),n=>n.type==='button' && text(n)==='')[0].props.onClick();
    open(); await h.flush();
    return {render, read, close, open, writes, h};
}

test('UTF-8, BOM and Shift_JIS bank files retain Japanese and select deposits, not withdrawals', async () => {
    const variants = [new TextEncoder().encode(contents),new TextEncoder().encode('\uFEFF'+contents),Uint8Array.from(Encoding.convert(Encoding.stringToCode(contents),{to:'SJIS',from:'UNICODE'}))];
    for (const data of variants) {
        const f = await fixture(); await f.read(new File([data],'bank.csv'));
        let tree=f.render();
        assert.ok(text(tree).includes('架空入金')); assert.ok(!text(tree).includes('\uFFFD'));
        const selects=nodes(tree,n=>n.type==='select');
        assert.deepEqual(selects.map(n=>n.props.value),[0,2,3]);
        nodes(tree,n=>n.type==='button'&&text(n).includes('マッチングへ'))[0].props.onClick();
        tree=f.render(); assert.ok(text(tree).includes('1,650')); assert.ok(!text(tree).includes('架空出金'));
        assert.equal(f.writes.length,0);
    }
});

test('successful reconciliation does not show stale selection errors after unpaid list refresh', async () => {
    const f=await fixture([{id:'qa',invoice_number:'QA-FICTIONAL',total_amount:1650,customer_name:'架空顧客',due_date:'2026-12-31'}],async (rows, refresh)=>{refresh(); return {success:1,failed:0};});
    await f.read(new File([contents],'bank.csv'));
    nodes(f.render(),n=>n.type==='button'&&text(n).includes('マッチングへ'))[0].props.onClick();
    nodes(f.render(),n=>n.type==='button'&&text(n).includes('消込確定'))[0].props.onClick();
    await f.h.flush();
    const tree=f.render(); assert.ok(text(tree).includes('消込処理完了'));
    assert.ok(text(tree).includes('成功: 1件')); assert.equal(nodes(tree,n=>n.props.role==='alert').length,0);
    assert.deepEqual(JSON.parse(JSON.stringify(f.writes)),[[{invoiceId:'qa',amount:1650,date:'2026-12-09'}]]);
});

test('late bank reads after close/reopen cannot overwrite a newer file',async()=>{
    const f=await fixture(),old=deferredFile(),next=deferredFile();
    const pendingOld=f.read(old.file);f.close();f.open();const pendingNew=f.read(next.file);
    next.resolve('日付,入金額,摘要\n2026-12-10,2200,新ファイル');await pendingNew;
    assert.ok(text(f.render()).includes('新ファイル'));
    old.resolve('日付,入金額,摘要\n2026-12-09,1100,旧ファイル');await pendingOld;
    assert.ok(text(f.render()).includes('新ファイル'));assert.ok(!text(f.render()).includes('旧ファイル'));
    assert.equal(f.writes.length,0);
});

test('latest file wins without closing and stale read failures do not replace its preview',async()=>{
    for(const fail of [false,true]){
        const f=await fixture(),old=deferredFile(),next=deferredFile();
        const a=f.read(old.file),b=f.read(next.file);
        next.resolve(contents);await b;
        if(fail)old.reject(new Error('old read failed'));else old.resolve('invalid');await a;
        assert.ok(text(f.render()).includes('架空入金'));
        assert.equal(nodes(f.render(),n=>n.props.role==='alert').length,0);
        assert.equal(f.writes.length,0);
    }
});

test('current read failure clears old rows and permits recovery',async()=>{
    const f=await fixture(),bad=deferredFile();const read=f.read(bad.file);
    bad.reject(new Error('CSV read failed'));await read;
    assert.ok(text(f.render()).includes('CSV read failed'));
    await f.read(new File([contents],'valid.csv'));
    assert.equal(nodes(f.render(),n=>n.props.role==='alert').length,0);
    assert.ok(text(f.render()).includes('架空入金'));assert.equal(f.writes.length,0);
});

test('matching validation and actual reconciliation failures remain visible',async()=>{
    const inv=[{id:'qa',invoice_number:'QA-FICTIONAL',total_amount:1650,customer_name:'架空顧客',due_date:'2026-12-31'}];
    const f=await fixture(inv,async()=>{throw new Error('消込を保存できませんでした');});
    await f.read(new File([contents],'bank.csv'));
    nodes(f.render(),n=>n.type==='button'&&text(n).includes('マッチングへ'))[0].props.onClick();
    nodes(f.render(),n=>n.type==='button'&&text(n).includes('消込確定'))[0].props.onClick();await f.h.flush();
    assert.ok(text(nodes(f.render(),n=>n.props.role==='alert')[0]).includes('消込を保存できませんでした'));
});
