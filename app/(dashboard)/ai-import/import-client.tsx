'use client';

import {useRef, useState} from 'react';
import SaveForm from '@/app/components/save-form';
import OrderLinesForm from '../orders/new/order-lines-form';
import {japanDate} from '@/utils/business-date';
import {reviewLines, suggestedCustomer, type ParsedOrder, type ReviewProduct} from '@/utils/ai-order-review';
import {parseOrderDocument, registerParsedOrderToDB} from './actions';

async function filePayload(file: File) {
    if (file.size > 8 * 1024 * 1024 || !['image/jpeg','image/png','application/pdf'].includes(file.type)) throw new Error('JPEG・PNG・PDF（8MB以内）を選択してください。');
    if (file.type.startsWith('image/')) {
        const url = URL.createObjectURL(file);
        try {
            const img = new Image();
            await new Promise<void>((resolve,reject) => {img.onload=()=>resolve();img.onerror=()=>reject(new Error('画像を読み込めません。'));img.src=url;});
            const ratio = Math.min(1,1200 / Math.max(img.width,img.height));
            const canvas = document.createElement('canvas');canvas.width=Math.round(img.width*ratio);canvas.height=Math.round(img.height*ratio);
            const ctx=canvas.getContext('2d');if(!ctx)throw new Error('画像を読み込めません。');
            ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
            return {base64:canvas.toDataURL('image/jpeg',.7).split(',')[1],mime:'image/jpeg'};
        } finally {URL.revokeObjectURL(url);}
    }
    const base64=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(new Error('PDFを読み込めません。'));reader.readAsDataURL(file);});
    return {base64,mime:file.type};
}

const field='w-full rounded-lg border border-slate-300 bg-white p-3';
export default function AIImportClient({customers,products}:{customers:{id:string;company_name:string}[];products:ReviewProduct[]}) {
    const [mode,setMode]=useState<'text'|'file'>('text');
    const [input,setInput]=useState('');const [file,setFile]=useState<File|null>(null);
    const [result,setResult]=useState<ParsedOrder|null>(null);
    const [parsing,setParsing]=useState(false);const [saving,setSaving]=useState(false);const [error,setError]=useState('');
    const revision=useRef(0);const lock=useRef(false);const [resultRevision,setResultRevision]=useState(0);
    function invalidate(){revision.current++;setResult(null);setError('');}
    async function parse(){
        if(lock.current)return;lock.current=true;
        const token=++revision.current;setResult(null);setError('');setParsing(true);
        try {
            const form=new FormData();
            if(mode==='text')form.set('text',input);else {if(!file)throw new Error('ファイルを選択してください。');const data=await filePayload(file);form.set('fileBase64',data.base64);form.set('fileMimeType',data.mime);}
            const next=await parseOrderDocument(form);
            if(token===revision.current){setResult(next);setResultRevision(token);}
        }catch(e){if(token===revision.current)setError(e instanceof Error?e.message:'解析できませんでした。');}
        finally{lock.current=false;setParsing(false);}
    }
    async function save(form:FormData){
        if(!result||resultRevision!==revision.current)return {error:'入力内容が変更されています。もう一度解析してください。'};
        setSaving(true);try{return await registerParsedOrderToDB(form);}finally{setSaving(false);}
    }
    const disabled=parsing||saving;
    return <div className="mx-auto max-w-5xl space-y-6">
        <header><h1 className="text-2xl font-bold">AI発注書取込</h1><p className="mt-2 text-slate-600">発注書を読み取り、顧客・明細・税率を確認してから受注として登録します。</p></header>
        <section className="space-y-4 rounded-2xl border bg-white p-6">
            <div className="flex gap-3"><button disabled={disabled} onClick={()=>{invalidate();setMode('text');}} className="rounded-lg border px-4 py-2" aria-pressed={mode==='text'}>テキスト・メール本文</button><button disabled={disabled} onClick={()=>{invalidate();setMode('file');}} className="rounded-lg border px-4 py-2" aria-pressed={mode==='file'}>画像・PDFファイル</button></div>
            {mode==='text'?<textarea aria-label="発注依頼の本文" disabled={disabled} value={input} onChange={e=>{invalidate();setInput(e.target.value);}} placeholder="発注依頼の本文を入力してください" className={field+' min-h-48'}/>:<label className="block">発注書（JPEG・PNG・PDF、8MB以内）<input disabled={disabled} type="file" accept="image/jpeg,image/png,application/pdf" onChange={e=>{invalidate();setFile(e.target.files?.[0]||null);}} className={field}/></label>}
            {error&&<p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p>}
            <button disabled={disabled||(mode==='text'?!input.trim():!file)} onClick={parse} className="rounded-lg bg-indigo-600 px-5 py-3 font-semibold text-white disabled:opacity-50">{parsing?'解析しています…':'AI解析をスタート'}</button>
        </section>
        {result&&<section key={resultRevision} className="space-y-4 rounded-2xl border bg-white p-6">
            <h2 className="text-xl font-bold">解析結果を確認して登録</h2>
            <p className="text-sm text-slate-600">読み取った顧客名：{result.customer_name||'不明'} ／ 抽出合計：{result.total_amount==null?'不明':`¥${result.total_amount.toLocaleString()}`}</p>
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">顧客と明細を確認してください。税率が未確認の行は選択が必要です。登録金額は、確認した数量・単価・税率から計算します。</p>
            <SaveForm action={save} successPath="/orders" className="space-y-5">
                <input type="hidden" name="ai_confidence" value={result.confidence??''}/>
                <div className="grid gap-4 sm:grid-cols-2">
                    <label>登録先の顧客<select required name="customer_id" defaultValue={suggestedCustomer(result.customer_name,customers)} className={field}><option value="">確認して選択してください</option>{customers.map(c=><option key={c.id} value={c.id}>{c.company_name}</option>)}</select></label>
                    <label>受注日<input required type="date" name="order_date" defaultValue={result.order_date||japanDate()} className={field}/></label>
                    <label>希望納品日<input type="date" name="delivery_date" defaultValue={result.delivery_date||''} className={field}/></label>
                </div>
                <OrderLinesForm products={products} initialLines={reviewLines(result,products)} title="登録する受注明細"/>
                <label className="flex items-start gap-3"><input required type="checkbox" name="review_confirmed" className="mt-1"/>顧客・明細・税率・合計を確認しました</label>
                <button type="submit" className="rounded-lg bg-emerald-700 px-5 py-3 font-semibold text-white">確認待ちの受注として登録</button>
            </SaveForm>
        </section>}
    </div>;
}
