import assert from 'node:assert/strict';
import test from 'node:test';
import {loadModule,nodes,text,hooks} from './operation-fixture.mjs';
import * as csv from '../utils/product-csv.ts';

function file(){let resolve,reject;const pending=new Promise((a,b)=>{resolve=a;reject=b;});return {file:{arrayBuffer:()=>pending},resolve:s=>resolve(new TextEncoder().encode(s).buffer),reject};}
async function fixture(){
    const h=hooks();let value={columns:[],encoding:'utf-8',delimiter:','};
    const mod=await loadModule(process.env.QA_TEMPLATE_SOURCE || 'app/(dashboard)/settings/csv-format-config.tsx',{'react':h.react,'@/utils/product-csv':csv});
    const render=()=>{h.reset();return mod.default({value,onChange:next=>value=next});};
    const read=f=>nodes(render(),n=>n.props.type==='file')[0].props.onChange({target:{files:[f],value:'file'}});
    const select=(option,next)=>nodes(render(),n=>n.type==='select'&&nodes(n,o=>o.type==='option'&&o.props.value===option).length)[0].props.onChange({target:{value:next}});
    render();await h.flush();
    return {h,render,read,select,value:()=>value,setValue:v=>{value=v;}};
}

test('pending template read preserves encoding changed by the user',async()=>{
    const f=await fixture(),slow=file();const read=f.read(slow.file);
    f.select('utf-8','shift_jis');f.render();await f.h.flush();
    slow.resolve('日付,金額,摘要');await read;
    assert.equal(f.value().encoding,'shift_jis');assert.equal(f.value().delimiter,',');
    assert.deepEqual(f.value().columns.map(c=>c.field),['date','amount','description']);
});

test('pending template uses the latest delimiter and preserves externally updated settings',async()=>{
    const f=await fixture(),slow=file();const read=f.read(slow.file);
    f.select(',','\\t');f.render();await f.h.flush();
    f.setValue({...f.value(),encoding:'shift_jis'});f.render();await f.h.flush();
    slow.resolve('日付\t金額\t摘要');await read;
    assert.equal(f.value().encoding,'shift_jis');assert.equal(f.value().delimiter,'\\t');
    assert.deepEqual(f.value().columns.map(c=>c.field),['date','amount','description']);
});

test('newer template wins over old success or failure without resetting changed settings',async()=>{
    for(const fail of [false,true]){
        const f=await fixture(),old=file(),next=file();const a=f.read(old.file),b=f.read(next.file);
        f.select('utf-8','shift_jis');f.render();await f.h.flush();
        next.resolve('新しい列,金額');await b;
        if(fail)old.reject(new Error('old failure'));else old.resolve('古い列,金額');await a;
        assert.equal(f.value().columns[0].header,'新しい列');assert.equal(f.value().encoding,'shift_jis');
        assert.equal(nodes(f.render(),n=>n.props.role==='alert').length,0);
    }
});

test('current malformed template preserves settings and mapping, then valid retry succeeds',async()=>{
    const f=await fixture();await f.read(new File(['日付,金額'],'valid.csv'));
    const previous=f.value();await f.read(new File(['"未完了'],'bad.csv'));
    assert.equal(f.value(),previous);assert.ok(text(f.render()).includes('テンプレートを読み込めませんでした'));
    await f.read(new File(['日付,摘要'],'retry.csv'));assert.equal(f.value().columns[1].field,'description');
    assert.equal(nodes(f.render(),n=>n.props.role==='alert').length,0);
});
