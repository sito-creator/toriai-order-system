import assert from 'node:assert/strict';import Encoding from 'encoding-japanese';
import {loadModule,nodes,hooks,text} from './operation-fixture.mjs';import * as csv from '../utils/product-csv.ts';
const h=hooks(),mod=await loadModule('app/(dashboard)/settings/csv-format-config.tsx',{'react':h.react,'@/utils/product-csv':csv});
let value={columns:[],encoding:'shift_jis',delimiter:','};function render(){h.reset();return mod.default({value,onChange:next=>value=next});}
const header='日付,借方勘定科目,貸方勘定科目,金額,摘要';
for(const bytes of [new TextEncoder().encode(header),Uint8Array.from(Encoding.convert(Encoding.stringToCode(header),{to:'SJIS',from:'UNICODE'}))]){
    const tree=render();await h.flush();await nodes(tree,n=>n.props.type==='file')[0].props.onChange({target:{files:[new File([bytes],'fixture.csv')],value:'file'}});
    assert.deepEqual(value.columns.map(c=>c.header),header.split(','));assert.deepEqual(value.columns.map(c=>c.field),['date','debit_account','credit_account','amount','description']);assert.equal(value.encoding,'shift_jis');
}
value={...value,delimiter:'\\t'};render();await h.flush();await nodes(render(),n=>n.props.type==='file')[0].props.onChange({target:{files:[new File(['日付\t金額\t"摘要\nメモ"'],'tab.csv')],value:'file'}});assert.equal(value.columns.length,3);assert.equal(value.columns[2].field,'description');
const previous=value;await nodes(render(),n=>n.props.type==='file')[0].props.onChange({target:{files:[new File(['"未完了'],'bad.csv')],value:'file'}});assert.equal(value,previous);assert.ok(text(render()).includes('テンプレートを読み込めませんでした'));
console.log('PASS: actual CSV template callback decodes UTF-8/SJIS without changing output encoding; tab/quoted multiline headers; malformed template leaves mapping intact and displays error');
