import assert from 'node:assert/strict';
import test from 'node:test';
import {loadModule,hooks,nodes,text} from './operation-fixture.mjs';

for(const kind of ['shared','product'])test(`${kind} form disables input before hydration, uses POST, and retains errors after hydration`,async()=>{
 const h=hooks();let calls=0,prevented=0,navigations=0;
 const action=async()=>{calls++;return {error:'保存失敗のテスト'};};
 const deps={react:h.react,'next/navigation':{useRouter:()=>({push(){navigations++;},refresh(){}})},'@/app/actions/products':{addProduct:action}};
 const m=await loadModule(kind==='shared'?'app/components/save-form.tsx':'app/(dashboard)/products/new/product-form.tsx',deps,{FormData:class extends FormData{constructor(){super();}}});
 const props=kind==='shared'?{action,successPath:'/saved',children:null}:{saveProductAction:action,children:null};
 const render=()=>{h.reset();return m.default(props);};
 let tree=render();assert.equal(tree.props.method,'post');assert.equal(nodes(tree,n=>n.type==='fieldset')[0].props.disabled,true);
 await tree.props.onSubmit({preventDefault(){prevented++;},currentTarget:{}});await h.flush();
 assert.equal(calls,0);assert.equal(prevented,1);
 tree=render();assert.equal(nodes(tree,n=>n.type==='fieldset')[0].props.disabled,false);
 await tree.props.onSubmit({preventDefault(){},currentTarget:{}});await h.flush();tree=render();
 assert.equal(calls,1);assert.equal(navigations,0);assert.match(text(nodes(tree,n=>n.props.role==='alert')[0]),/保存失敗/);
 assert.equal(nodes(tree,n=>n.type==='fieldset')[0].props.disabled,false);
});

test('a server refresh cannot replace the comparison snapshot under dirty product inputs',async()=>{
 const h=hooks();
 const m=await loadModule('app/(dashboard)/products/new/product-form.tsx',{react:h.react,'next/navigation':{useRouter:()=>({push(){},refresh(){}})},'@/app/actions/products':{addProduct:async()=>({id:'saved'})}});
 h.reset();let tree=m.default({expectedProduct:'original',children:null});await h.flush();
 assert.equal(nodes(tree,n=>n.props.name==='expected_product')[0].props.value,'original');
 h.reset();tree=m.default({expectedProduct:'newer-server-value',children:null});
 assert.equal(nodes(tree,n=>n.props.name==='expected_product')[0].props.value,'original');
});
