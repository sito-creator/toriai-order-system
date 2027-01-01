import assert from 'node:assert/strict';
import { hooks, loadModule, nodes, text } from './operation-fixture.mjs';
import { buildJournalCsv } from '../utils/journal-csv.ts';

const state = hooks();
let exported;
const { default: Table } = await loadModule('app/(dashboard)/journal/journal-table.tsx', {
    react: state.react,
    '@/utils/journal-csv': { buildJournalCsv(rows, format) {
        const result = buildJournalCsv(rows, format);
        exported = new TextDecoder().decode(result.bytes);
        return result;
    } },
}, {
    document: { createElement: () => ({ click(){}, remove(){} }), body: { appendChild(){} } },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL(){} },
    setTimeout: fn => fn(),
});
const base = {debit_account:'普通預金',credit_account:'売掛金',source_type:'入金'};
const entries = [
    {...base,id:'a',date:'',amount:550,description:'legacy'},
    {...base,id:'b',date:'2026-12-11',amount:1100,description:'confirmed'},
];
function view(rows=entries) {
    state.reset();
    const tree = Table({entries:rows});
    const toggle = nodes(tree,n=>n.props?.type==='checkbox')[0];
    const button = nodes(tree,n=>n.type==='button' && text(n).includes('CSV出力'))[0];
    return {summary:text(tree),toggle,button};
}
const initial = view();
assert.equal(initial.button.props.disabled,true);
assert.match(initial.summary,/1件（合計¥550）/);
assert.match(initial.summary,/合計金額: ¥1,650/);
initial.toggle.props.onChange({target:{checked:true}});
const dated = view();
assert.match(dated.summary,/合計金額: ¥1,100/);
assert.equal(dated.button.props.disabled,false);
dated.button.props.onClick();
assert.match(exported,/confirmed/);
assert.doesNotMatch(exported,/legacy/);
assert.equal(view(entries.slice(0,1)).button.props.disabled,true);
dated.toggle.props.onChange({target:{checked:false}});
assert.equal(view().button.props.disabled,true);
assert.equal(view(entries.slice(1)).button.props.disabled,false);
