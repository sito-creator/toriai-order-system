'use client';

import { useState, useRef, useTransition, useEffect } from 'react';
import { Upload, FileText, CheckCircle2, X, ArrowRight, Banknote, AlertCircle, ChevronDown } from 'lucide-react';
import { reconcileBankRows } from './payment-actions';
import { matchBankRows, bankSelectionError } from '@/utils/bank-matching';
import { paymentDate } from '@/utils/payment-date';
import { detectBankColumns, isOutgoingBankColumn } from '@/utils/bank-columns';
import { csvRecords, decodeProductCsv } from '@/utils/product-csv';

type Invoice = { id: string; invoice_number: string; total_amount: number; customer_name: string; due_date: string; };

export default function BankCsvImport({ unpaidInvoices }: { unpaidInvoices: Invoice[] }) {
    const [open, setOpen] = useState(false);
    const [step, setStep] = useState<'upload' | 'configure' | 'match' | 'done'>('upload');
    const [headers, setHeaders] = useState<string[]>([]);
    const [rows, setRows] = useState<string[][]>([]);
    const [dateCol, setDateCol] = useState(-1);
    const [amountCol, setAmountCol] = useState(-1);
    const [descCol, setDescCol] = useState(-1);
    const [matchRows, setMatchRows] = useState<{ date: string; amount: number; desc: string; invoiceId: string; }[]>([]);
    const [isPending, startTransition] = useTransition();
    const [results, setResults] = useState({ success: 0, failed: 0 });
    const fileRef = useRef<HTMLInputElement>(null);
    const [error,setError] = useState('');
    const readRevision = useRef(0);
    const [isReading, setIsReading] = useState(false);
    const selectionError = step === 'match' ? bankSelectionError(matchRows, unpaidInvoices) : '';

    useEffect(() => () => { readRevision.current++; }, []);

    const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        e.target.value = '';
        reset();
        const current = readRevision.current;
        setIsReading(true);
        try {
            const contents = decodeProductCsv(await file.arrayBuffer());
            if (current !== readRevision.current) return;
            const records = csvRecords(contents);
            if (records.length < 2) throw new Error('CSVにデータがありません。');
            const [h, ...r] = records;
            const invalid = r.findIndex(row => row.length !== h.length);
            if (invalid >= 0) throw new Error(`${invalid + 2}行目の列数が見出しと一致しません。`);
            const detected = detectBankColumns(h);
            setHeaders(h); setRows(r);
            setDateCol(detected.date); setAmountCol(detected.amount); setDescCol(detected.description);
            setStep('configure');
        } catch (e) {
            if (current === readRevision.current) {
                setError(e instanceof Error ? e.message : 'CSVを読み込めませんでした。UTF-8またはShift_JISのCSVを確認してください。');
            }
        } finally {
            if (current === readRevision.current) setIsReading(false);
        }
    };

    const handleConfigure = () => {
        if (amountCol < 0) return;
        if (dateCol < 0 || dateCol === amountCol) {
            setError('入金額とは異なる日付列を選択してください。'); return;
        }
        if (isOutgoingBankColumn(headers[amountCol] || '')) {
            setError('出金・残高の列は入金額に使用できません。入金額の列を選択してください。');
            return;
        }
        if (amountCol === dateCol || amountCol === descCol) {
            setError('入金額には日付・摘要と異なる列を選択してください。');
            return;
        }
        const parsed: typeof matchRows = [];
        for (const [index, row] of rows.entries()) {
            const raw = (row[amountCol] ?? '').trim();
            if (!raw) continue;
            const valid = /^[¥￥]?\s*-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw);
            const amount = Number(raw.replace(/[,¥￥\s]/g, ''));
            if (!valid || !Number.isSafeInteger(amount)) {
                setError(`データの${index + 1}行目の入金額「${raw}」を確認してください。`);
                return;
            }
            if (amount <= 0) continue;
            let date: string;
            try { date = paymentDate(row[dateCol]); }
            catch { setError(`データの${index + 1}行目の入金日を確認してください。年月日（例：2026-12-17）が必要です。`); return; }
            parsed.push({
                date,
                amount,
                desc: descCol >= 0 ? row[descCol] || '' : '',
                invoiceId: '',
            });
        }
        setMatchRows(matchBankRows(parsed,unpaidInvoices));
        setError('');
        setStep('match');
    };

    const handleExecute = () => {
        if(selectionError){setError(selectionError);return;}
        startTransition(async () => {
            setError('');
            try {
                const result=await reconcileBankRows(matchRows.filter(row=>row.invoiceId).map(row=>({invoiceId:row.invoiceId,amount:row.amount,date:row.date})));
                setResults(result);setStep('done');
            }catch(e){setError(e instanceof Error?e.message:'消込対象を確認できませんでした。');}
        });
    };

    const reset = () => { readRevision.current++; setIsReading(false); setDateCol(-1); setAmountCol(-1); setDescCol(-1); setStep('upload'); setHeaders([]); setRows([]); setMatchRows([]); setResults({ success: 0, failed: 0 }); setError(''); };

    if (!open) return (
        <button onClick={() => setOpen(true)} className="flex items-center gap-2 bg-white border border-indigo-200 text-indigo-700 px-4 py-2.5 rounded-xl font-bold text-sm hover:bg-indigo-50 transition-all shadow-sm">
            <Upload size={16} /> 銀行CSVインポート
        </button>
    );

    return (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                <h2 className="text-lg font-bold text-slate-800 flex items-center gap-2">
                    <Upload size={18} className="text-indigo-500" /> 銀行CSVインポートで消込
                </h2>
                <button disabled={isPending} onClick={() => { setOpen(false); reset(); }} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
            </div>

            {/* Steps indicator */}
            <div className="px-6 py-3 bg-slate-50 border-b border-slate-100 flex items-center gap-2 text-xs font-bold">
                {['CSVアップロード', 'カラム設定', 'マッチング', '完了'].map((label, i) => {
                    const stepIndex = ['upload', 'configure', 'match', 'done'].indexOf(step);
                    return (
                        <div key={label} className="flex items-center gap-2">
                            {i > 0 && <ArrowRight size={12} className="text-slate-300" />}
                            <span className={i <= stepIndex ? 'text-indigo-600' : 'text-slate-400'}>{label}</span>
                        </div>
                    );
                })}
            </div>

            <div className="p-6">
                {(error||selectionError)&&<p role="alert" className="mb-4 rounded-lg bg-rose-50 p-3 text-rose-700">{error||selectionError}</p>}
                {step === 'upload' && (
                    <div className="text-center py-8">
                        <input type="file" ref={fileRef} className="hidden" accept=".csv" onChange={handleFile} />
                        {isReading && <p role="status" className="mb-3 text-sm text-indigo-600">CSVを読み込んでいます…</p>}
                        <FileText size={40} className="mx-auto text-slate-300 mb-4" />
                        <p className="font-bold text-slate-700 mb-1">銀行の入出金明細CSVをアップロード</p>
                        <p className="text-sm text-slate-500 mb-6">UTF-8またはShift_JISの銀行明細CSVを選択してください</p>
                        <button onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-sm transition-all">
                            <Upload size={16} /> CSVファイルを選択
                        </button>
                    </div>
                )}

                {step === 'configure' && (
                    <div className="space-y-4">
                        <p className="text-sm text-slate-600"><span className="font-bold">{rows.length}</span>行のデータを検出しました。各カラムの役割を選択してください。</p>
                        <p className="text-sm text-amber-800">入金額の列を確認してください。候補が複数ある場合や出金額との区別がつかない場合は、自動選択しません。</p>
                        <div className="grid grid-cols-3 gap-4">
                            {[{ label: '日付列', val: dateCol, set: setDateCol }, { label: '入金額列', val: amountCol, set: setAmountCol }, { label: '摘要列', val: descCol, set: setDescCol }].map(({ label, val, set }) => (
                                <div key={label} className="space-y-1.5">
                                    <label className="text-xs font-bold text-slate-600">{label}{label === '入金額列' && <span className="text-rose-500">*</span>}</label>
                                    <select aria-label={label} value={val} onChange={e => set(Number(e.target.value))} className="w-full bg-slate-50 border border-slate-200 rounded-lg py-2 px-3 text-sm outline-none focus:border-indigo-500">
                                        <option value={-1}>-- 選択 --</option>
                                        {headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
                                    </select>
                                </div>
                            ))}
                        </div>
                        {/* Preview */}
                        <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-48">
                            <table className="w-full text-xs"><thead className="bg-slate-50 sticky top-0"><tr>{headers.map((h, i) => (
                                <th key={i} className={`py-2 px-3 text-left font-medium whitespace-nowrap ${i === dateCol ? 'bg-blue-50 text-blue-700' : i === amountCol ? 'bg-emerald-50 text-emerald-700' : i === descCol ? 'bg-amber-50 text-amber-700' : 'text-slate-500'}`}>{h}</th>
                            ))}</tr></thead><tbody className="divide-y divide-slate-100">{rows.slice(0, 5).map((row, ri) => (
                                <tr key={ri}>{row.map((cell, ci) => <td key={ci} className={`py-1.5 px-3 whitespace-nowrap ${ci === dateCol ? 'bg-blue-50/50' : ci === amountCol ? 'bg-emerald-50/50' : ci === descCol ? 'bg-amber-50/50' : ''}`}>{cell}</td>)}</tr>
                            ))}</tbody></table>
                        </div>
                        <div className="flex justify-end">
                            <button onClick={handleConfigure} disabled={amountCol < 0 || dateCol < 0} className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-sm transition-all disabled:opacity-50 flex items-center gap-2">
                                マッチングへ <ArrowRight size={16} />
                            </button>
                        </div>
                    </div>
                )}

                {step === 'match' && (
                    <div className="space-y-4">
                        <p className="text-sm text-slate-600"><span className="font-bold text-emerald-600">{matchRows.filter(r => r.invoiceId).length}</span>件を選択 / 全{matchRows.length}件</p>
                        <p className="text-sm text-amber-800">同額の請求書や入金が複数ある場合は自動で紐づけません。摘要と請求書を確認し、1件ずつ選択してください。</p>
                        <div className="overflow-x-auto border border-slate-200 rounded-xl max-h-[400px]">
                            <table className="w-full text-sm"><thead className="bg-slate-50 border-b border-slate-200 sticky top-0"><tr>
                                <th className="py-2.5 px-4 text-left font-medium text-slate-500">日付</th>
                                <th className="py-2.5 px-4 text-right font-medium text-slate-500">入金額</th>
                                <th className="py-2.5 px-4 text-left font-medium text-slate-500">摘要</th>
                                <th className="py-2.5 px-4 text-left font-medium text-slate-500">マッチ先請求書</th>
                            </tr></thead><tbody className="divide-y divide-slate-100">
                                {matchRows.map((row, i) => (
                                    <tr key={i} className={row.invoiceId ? 'bg-emerald-50/30' : ''}>
                                        <td className="py-2.5 px-4 font-mono text-xs">{row.date || '-'}</td>
                                        <td className="py-2.5 px-4 text-right font-bold font-mono">¥{row.amount.toLocaleString()}</td>
                                        <td className="py-2.5 px-4 text-slate-600 max-w-[200px] truncate">{row.desc || '-'}</td>
                                        <td className="py-2.5 px-4">
                                            <select aria-label={`${i+1}行目の請求書`} disabled={isPending} value={row.invoiceId} onChange={e => { const n = [...matchRows]; n[i] = { ...n[i], invoiceId: e.target.value }; setMatchRows(n); }}
                                                className="w-full bg-white border border-slate-200 rounded px-2 py-1.5 text-xs outline-none focus:border-indigo-400">
                                                <option value="">-- 未選択 --</option>
                                                {unpaidInvoices.filter(inv=>Number(inv.total_amount)===row.amount).map(inv => (
                                                    <option key={inv.id} value={inv.id} disabled={matchRows.some((other,index)=>index!==i&&other.invoiceId===inv.id)}>{inv.invoice_number || '未発番'} / {inv.customer_name} / ¥{inv.total_amount.toLocaleString()}</option>
                                                ))}
                                            </select>
                                        </td>
                                    </tr>
                                ))}
                            </tbody></table>
                        </div>
                        <div className="flex items-center justify-between">
                            <button disabled={isPending} onClick={() => setStep('configure')} className="text-sm font-bold text-slate-500 hover:text-slate-700">← 戻る</button>
                            <button onClick={handleExecute} disabled={isPending || !!selectionError || matchRows.filter(r => r.invoiceId).length === 0}
                                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-sm transition-all disabled:opacity-50 flex items-center gap-2">
                                {isPending ? '処理中...' : <><Banknote size={16} /> {matchRows.filter(r => r.invoiceId).length}件を消込確定</>}
                            </button>
                        </div>
                    </div>
                )}

                {step === 'done' && (
                    <div className="text-center py-8">
                        <CheckCircle2 size={48} className="mx-auto text-emerald-500 mb-4" />
                        <p className="font-bold text-slate-900 text-lg mb-2">消込処理完了</p>
                        <p className="text-sm text-slate-600 mb-1">成功: <span className="font-bold text-emerald-600">{results.success}件</span></p>
                        {results.failed > 0 && <p className="text-sm text-rose-600 font-bold">失敗: {results.failed}件</p>}
                        <button onClick={() => { setOpen(false); reset(); window.location.reload(); }} className="mt-6 px-5 py-2.5 bg-indigo-600 text-white rounded-xl font-bold text-sm hover:bg-indigo-700 transition-all">閉じる</button>
                    </div>
                )}
            </div>
        </div>
    );
}
