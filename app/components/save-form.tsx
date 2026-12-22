'use client';
import {useSyncExternalStore,useState,useTransition} from 'react';
import type {ReactNode} from 'react';
import {useRouter} from 'next/navigation';
const subscribeReady = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export default function SaveForm({action,successPath,children,className,resetOnSuccess=false}: {action:(form:FormData)=>Promise<{id?:string;error?:string;cancelled?:boolean}>;successPath:string;children:ReactNode;className?:string;resetOnSuccess?:boolean}) {
    const [error,setError]=useState('');
    const [pending,startTransition]=useTransition();
    const router=useRouter();
    const ready=useSyncExternalStore(subscribeReady,clientReady,serverReady);
    return <form method="post" className={className} onSubmit={event=>{
        event.preventDefault();
        if(!ready || pending)return;
        const element=event.currentTarget;
        const form=new FormData(element);
        startTransition(async()=>{
        setError('');
        try {
            const result=await action(form);
            if(result.cancelled)return;
            if(result.error || !result.id){setError(result.error || '保存できませんでした。入力内容をご確認ください。');return;}
            if(resetOnSuccess)element.reset();
            router.push(successPath);router.refresh();
        } catch {setError('保存できませんでした。入力内容は保持されています。再度お試しください。');}
    });}}>
        {error && <p role="alert" className="p-4 mb-4 rounded-xl bg-rose-50 text-rose-700">{error}</p>}
        {pending && <p role="status" className="mb-4 text-indigo-700">保存しています…</p>}
        {!ready && <p role="status" className="mb-4 text-slate-500">入力フォームを準備しています…</p>}
        <fieldset disabled={!ready || pending} className="contents">{children}</fieldset>
    </form>;
}
