'use client';
import {productPrice} from '@/utils/product-price';

import { useState } from 'react';
import { japanDate } from '@/utils/business-date';
import { Plus, Trash2, Package } from 'lucide-react';

type Product = {
    id: string;
    product_name: string;
    product_code: string | null;
    standard_price?: number | null;
    price?: number | null;
    tax_rate: number | null;
    unit: string | null;
};

type Line = {
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price: number;
    amount: number;
    tax_rate: number;
    tax_amount: number;
    delivery_date?: string;
    unit?: string;
};

export default function OrderLinesForm({ products, initialLines = [], title = "受注明細", showDeliveryDate = false }: { products: Product[], initialLines?: Line[], title?: string, showDeliveryDate?: boolean }) {
    const [draftLines, setLines] = useState<Line[]>(initialLines);

    // Allocate the difference in rounded tax as each line enters its rate group.
    const amountsByRate = new Map<number, number>();
    const lines = draftLines.map(line => {
        const rate = Number(line.tax_rate);
        const previous = amountsByRate.get(rate) ?? 0;
        const next = previous + Number(line.amount);
        amountsByRate.set(rate, next);
        const tax = rate < 0 ? 0 : Math.floor(next * rate / 100) - Math.floor(previous * rate / 100);
        return { ...line, tax_amount: tax };
    });

    const addLine = () => {
        setLines(prev => [...prev, {
            product_id: '',
            product_name: '',
            quantity: 1,
            unit_price: 0,
            amount: 0,
            tax_rate: 10,
            tax_amount: 0,
            delivery_date: showDeliveryDate ? japanDate() : undefined,
            unit: '',
        }]);
    };

    const removeLine = (index: number) => {
        setLines(prev => prev.filter((_, i) => i !== index));
    };

    const updateLine = (index: number, field: keyof Line, value: any) => {
        setLines(prev => {
            const updated = [...prev];
            const line = { ...updated[index] };

            if (field === 'product_id') {
                const product = products.find(p => p.id === value);
                line.product_id = product?.id ?? '';
                line.product_name = product?.product_name ?? '';
                line.unit = product?.unit ?? '';
                line.unit_price = product ? productPrice(product) : 0;
                line.tax_rate = Number(product?.tax_rate ?? 10);
            } else {
                (line as any)[field] = value;
            }
            line.amount = Number(line.quantity) * Number(line.unit_price);

            updated[index] = line;
            return updated;
        });
    };

    const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
    const totalTax = lines.reduce((sum, l) => sum + l.tax_amount, 0);
    const grandTotal = subtotal + totalTax;

    return (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-4 mb-6">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <h2 className="text-sm font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                    <Package size={16} className="text-indigo-600" />
                    {title}
                </h2>
                <button type="button" onClick={addLine} className="flex items-center gap-1.5 text-sm font-bold text-indigo-600 bg-indigo-50 hover:bg-indigo-100 px-3 py-1.5 rounded-lg transition-colors">
                    <Plus size={16} />
                    明細を追加
                </button>
            </div>

            <input type="hidden" name="lines" value={JSON.stringify(lines)} readOnly />

            {lines.length === 0 ? (
                <div className="text-center py-10 text-slate-400">
                    <Package size={36} className="mx-auto mb-3 text-slate-300" />
                    <p className="font-medium">明細行がまだありません</p>
                    <p className="text-xs mt-1">「明細を追加」ボタンから商品を追加してください</p>
                </div>
            ) : (
                <div className="space-y-3">
                    {lines.map((line, i) => (
                        <div key={i} className="bg-slate-50 border border-slate-200 rounded-xl p-4 hover:border-indigo-200 transition-colors">
                            <div className="flex items-start gap-3">
                                <span className="text-xs font-bold text-slate-400 bg-white border border-slate-200 rounded-lg w-7 h-7 flex items-center justify-center mt-6 shrink-0">{i + 1}</span>
                                <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                                    {showDeliveryDate && (
                                        <div className="space-y-1">
                                            <label className="text-xs font-bold text-slate-500">納品日</label>
                                            <input
                                                type="date"
                                                aria-label={`明細${i + 1}の納品日`}
                                                required
                                                value={line.delivery_date || ''}
                                                onChange={(e) => updateLine(i, 'delivery_date', e.target.value)}
                                                className="w-full bg-white border border-slate-200 rounded-lg py-2 px-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2"
                                            />
                                        </div>
                                    )}
                                    <div className="sm:col-span-2 min-w-0 space-y-1">
                                        <label className="text-xs font-bold text-slate-500 flex items-center justify-between">
                                            <span>商品</span>
                                            <a href="/products/new" target="_blank" className="text-[10px] text-indigo-600 hover:text-indigo-800 font-normal">マスタ追加</a>
                                        </label>
                                        <select
                                            required={!line.product_name}
                                            value={line.product_id}
                                            aria-label={`明細${i + 1}の商品`}
                                            title={line.product_name}
                                            onChange={(e) => updateLine(i, 'product_id', e.target.value)}
                                            className="w-full bg-white border border-slate-200 rounded-lg py-2 px-2.5 text-sm font-bold outline-none focus:border-indigo-500 focus:ring-2 cursor-pointer"
                                        >
                                            {line.product_id === '' && line.product_name ? (
                                                <option value="">{line.product_name}</option>
                                            ) : (
                                                <option value="">商品を選択</option>
                                            )}
                                            {products.map(p => (
                                                <option key={p.id} value={p.id}>{p.product_code ? `[${p.product_code}] ` : ''}{p.product_name}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div className="space-y-1">
                                        <label className="text-xs font-bold text-slate-500">数量</label>
                                        <input
                                            type="number"
                                            min="0"
                                            value={line.quantity}
                                            aria-label={`明細${i + 1}の数量`}
                                            onChange={(e) => updateLine(i, 'quantity', Number(e.target.value))}
                                            className="w-full bg-white border border-slate-200 rounded-lg py-2 px-2.5 text-sm font-bold font-mono outline-none focus:border-indigo-500 focus:ring-2"
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <label className="text-xs font-bold text-slate-500">単価</label>
                                        <input
                                            type="number"
                                            min="0"
                                            value={line.unit_price}
                                            aria-label={`明細${i + 1}の単価`}
                                            onChange={(e) => updateLine(i, 'unit_price', Number(e.target.value))}
                                            className="w-full bg-white border border-slate-200 rounded-lg py-2 px-2.5 text-sm font-bold font-mono outline-none focus:border-indigo-500 focus:ring-2"
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <label className="text-xs font-bold text-slate-500">税率区分</label>
                                        <select
                                            value={line.tax_rate}
                                            aria-label={`明細${i + 1}の税率区分`}
                                            onChange={(e) => updateLine(i, 'tax_rate', Number(e.target.value))}
                                            className="w-full bg-white border border-slate-200 rounded-lg py-2 px-2.5 text-sm font-bold outline-none focus:border-indigo-500 focus:ring-2"
                                        >
                                            {line.tax_rate < 0 && <option value={-1}>税率を確認してください</option>}
                                            <option value={10}>10%（標準）</option>
                                            <option value={8}>8%（軽減）</option>
                                            <option value={0}>非課税</option>
                                        </select>
                                    </div>
                                    <div className="space-y-1">
                                        <label className="text-xs font-bold text-slate-500">小計</label>
                                        <div className="py-2 px-2.5 bg-white border border-slate-200 rounded-lg text-sm font-bold font-mono text-indigo-700">
                                            ¥{line.amount.toLocaleString()}
                                        </div>
                                    </div>
                                </div>
                                <button type="button" onClick={() => removeLine(i)} className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors mt-6 shrink-0">
                                    <Trash2 size={16} />
                                </button>
                            </div>
                        </div>
                    ))}

                    {/* 合計 */}
                    <div className="bg-indigo-50 border border-indigo-200 rounded-xl p-4 mt-4">
                        <div className="flex justify-end gap-5 mb-3 text-xs text-slate-600">
                            {[10, 8, 0].map(rate => {
                                const taxable = lines.filter(l => Number(l.tax_rate) === rate).reduce((sum, l) => sum + l.amount, 0);
                                const tax = lines.filter(l => Number(l.tax_rate) === rate).reduce((sum, l) => sum + l.tax_amount, 0);
                                if (!taxable) return null;
                                return <span key={rate}>{rate === 0 ? '非課税' : `${rate}%対象`}: ¥{taxable.toLocaleString()}（税 ¥{tax.toLocaleString()}）</span>;
                            })}
                        </div>
                        <div className="flex justify-end gap-8 text-sm">
                            <div className="text-right space-y-1.5">
                                <p className="text-slate-500">小計</p>
                                <p className="text-slate-500">消費税</p>
                                <p className="font-bold text-indigo-700 text-base pt-1 border-t border-indigo-300">合計（税込）</p>
                            </div>
                            <div className="text-right font-mono font-bold space-y-1.5">
                                <p className="text-slate-700">¥{subtotal.toLocaleString()}</p>
                                <p className="text-slate-700">¥{totalTax.toLocaleString()}</p>
                                <p className="text-indigo-700 text-lg pt-1 border-t border-indigo-300">¥{grandTotal.toLocaleString()}</p>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
