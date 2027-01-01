import assert from 'node:assert/strict';import {loadModule,hooks,nodes} from './operation-fixture.mjs';
for(const success of [true,false]){
    const h=hooks();let resets=0,navigations=0;
    const m=await loadModule('app/components/save-form.tsx',{'react':h.react,'next/navigation':{useRouter:()=>({push(){navigations++;},refresh(){}})}},{FormData:class extends FormData{constructor(){super();}}});
    h.reset();m.default({resetOnSuccess:true,successPath:'/saved',action:async()=>({id:'saved'}),children:null});await h.flush();
    h.reset();const tree=m.default({resetOnSuccess:true,successPath:'/saved',action:async()=>success?{id:'saved'}:{error:'write failed'},children:null});
    tree.props.onSubmit({preventDefault(){},currentTarget:{reset(){resets++;}}});await h.flush();assert.equal(resets,success?1:0);assert.equal(navigations,success?1:0);
    if(!success){h.reset();const failed=m.default({resetOnSuccess:true,successPath:'/saved',action:async()=>({error:'write failed'}),children:null});assert.ok(nodes(failed,n=>n.props.role==='alert').length);}
}
console.log('PASS: shared save form resets only after confirmed success when requested, preserving input and error on failed save');
