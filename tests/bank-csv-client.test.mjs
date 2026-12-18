import assert from 'node:assert/strict';import fs from 'node:fs/promises';import vm from 'node:vm';import ts from 'typescript';import * as jsx from 'react/jsx-runtime';import * as icons from 'lucide-react';import * as matching from '../utils/bank-matching.ts';
import * as paymentDates from '../utils/payment-date.ts';
import * as columns from '../utils/bank-columns.ts';import * as csv from '../utils/product-csv.ts';
const slots=[];let cursor=0;const reads=[],writes=[];
const react={useEffect(){},useState(v){const i=cursor++;if(!(i in slots))slots[i]=v;return[slots[i],n=>slots[i]=typeof n==='function'?n(slots[i]):n]},useRef(v){const i=cursor++;return slots[i]??={current:v}},useTransition(){return[false,fn=>fn()]}};
class Reader{readAsText(file){reads.push(file.text().then(result=>this.onload({target:{result}})))}}
const context=vm.createContext({FileReader:Reader,Number,String,Map,Set});const deps={'react':react,'react/jsx-runtime':jsx,'lucide-react':icons,'@/utils/bank-matching':matching,'@/utils/payment-date':paymentDates,'@/utils/bank-columns':columns,'@/utils/product-csv':csv,'./payment-actions':{reconcileBankRows:async rows=>{writes.push(rows);return {success:rows.length,failed:0}}}};
const src=await fs.readFile(new URL('../app/(dashboard)/payments/bank-csv-import.tsx',import.meta.url),'utf8');const mod=new vm.SourceTextModule(ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{context});await mod.link(name=>{const d=deps[name];assert.ok(d,name);return new vm.SyntheticModule(Object.keys(d),function(){for(const[k,v]of Object.entries(d))this.setExport(k,v)},{context})});await mod.evaluate();
function nodes(root,p){const a=[];function walk(n){if(Array.isArray(n))return n.forEach(walk);if(!n||typeof n!=='object')return;if(p(n))a.push(n);walk(n.props?.children)}walk(root);return a}
function text(n){return Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.props?.children):n==null?'':String(n)}
const inv=[{id:'a',invoice_number:'QA-A',total_amount:100,customer_name:'仮A'},{id:'b',invoice_number:'QA-B',total_amount:100,customer_name:'仮B'}];function render(){cursor=0;return mod.namespace.default({unpaidInvoices:inv})}let tree=render();nodes(tree,n=>n.type==='button')[0].props.onClick();tree=render();await nodes(tree,n=>n.type==='input'&&n.props.type==='file')[0].props.onChange({target:{files:[new File(['日付,入金額,摘要\n2026-11-15,100,A\n2026-11-15,100,B'],'fixture.csv')],value:'file'}});await Promise.all(reads);tree=render();nodes(tree,n=>n.type==='button'&&text(n).includes('マッチングへ'))[0].props.onClick();tree=render();let selects=nodes(tree,n=>n.type==='select');assert.deepEqual(selects.map(n=>n.props.value),['','']);let submit=()=>nodes(tree,n=>n.type==='button'&&text(n).includes('消込確定'))[0];assert.equal(submit().props.disabled,true);
selects[0].props.onChange({target:{value:'a'}});tree=render();selects=nodes(tree,n=>n.type==='select');assert.equal(nodes(selects[1],n=>n.type==='option'&&n.props.value==='a')[0].props.disabled,true);selects[1].props.onChange({target:{value:'a'}});tree=render();assert.equal(submit().props.disabled,true);assert.ok(text(tree).includes('同じ請求書を複数の入金に指定できません'));await submit().props.onClick();assert.equal(writes.length,0);
selects=nodes(tree,n=>n.type==='select');selects[1].props.onChange({target:{value:'b'}});tree=render();assert.equal(submit().props.disabled,false);await submit().props.onClick();assert.equal(writes.length,1);assert.deepEqual(JSON.parse(JSON.stringify(writes[0])),[{invoiceId:'a',amount:100,date:'2026-11-15'},{invoiceId:'b',amount:100,date:'2026-11-15'}]);console.log('PASS: actual client callbacks preserve bank dates and require distinct manual choices; only mock reconciliation called');

for (const invalid of ['1100abc', '1.1.0', '1,10']) {
    slots.length = 0;
    tree = render();
    nodes(tree, n => n.type === 'button')[0].props.onClick();
    tree = render();
    const file = new File([`日付,入金額,摘要\n2026-11-15,100,A\n2026-11-15,"${invalid}",B`], 'invalid.csv');
    await nodes(tree, n => n.props.type === 'file')[0].props.onChange({target: {files: [file]}});
    await Promise.all(reads);
    tree = render();
    nodes(tree, n => n.type === 'button' && text(n).includes('マッチングへ'))[0].props.onClick();
    tree = render();
    assert.ok(text(nodes(tree, n => n.props.role === 'alert')[0]).includes(invalid));
    assert.ok(nodes(tree, n => n.type === 'button' && text(n).includes('マッチングへ')).length);
    assert.equal(writes.length, 1);
}

// The real file/configure callbacks must select the deposit, never the earlier withdrawal.
slots.length=0; tree=render(); nodes(tree,n=>n.type==='button')[0].props.onClick(); tree=render();
await nodes(tree,n=>n.props.type==='file')[0].props.onChange({target:{files:[new File(['日付,出金額,入金額,摘要\n2026-12-17,550,,架空出金\n2026-12-17,,1100,架空入金'],'bank.csv')]}});
await Promise.all(reads); tree=render();
assert.equal(nodes(tree,n=>n.type==='select'&&n.props['aria-label']==='入金額列')[0].props.value,2);
nodes(tree,n=>n.type==='button'&&text(n).includes('マッチングへ'))[0].props.onClick(); tree=render();
assert.ok(text(tree).includes('1,100')); assert.ok(!text(tree).includes('550')); assert.ok(!text(tree).includes('架空出金'));
nodes(tree,n=>n.type==='button'&&text(n).includes('戻る'))[0].props.onClick(); tree=render();
nodes(tree,n=>n.type==='select'&&n.props['aria-label']==='入金額列')[0].props.onChange({target:{value:'1'}}); tree=render();
nodes(tree,n=>n.type==='button'&&text(n).includes('マッチングへ'))[0].props.onClick(); tree=render();
assert.ok(text(tree).includes('出金・残高の列は入金額に使用できません'));
assert.equal(writes.length,1);
