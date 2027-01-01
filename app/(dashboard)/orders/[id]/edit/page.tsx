import { getCurrentCompanyId } from '@/utils/auth';
import OrderSaveForm from '@/app/components/order-save-form';
import { createClient } from '@/utils/supabase/server';
import { redirect, notFound } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, Save, ShoppingBag } from 'lucide-react';
import OrderLinesForm from '../../new/order-lines-form';

export default async function EditOrderPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = await params;
    const supabase = await createClient();
    const companyId = await getCurrentCompanyId();

    // 顧客一覧を取得（プルダウン用）
    const { data: customers } = await supabase
        .from('customers')
        .select('id, company_name').eq('company_id', companyId)
        .order('company_name');

    // 商品一覧を取得（明細行用）
    const { data: products } = await supabase
        .from('products')
        .select('*').eq('company_id', companyId)
        .order('product_name');
    
    // 受注データとその明細を取得
    const { data: order, error: orderError } = await supabase
        .from('orders')
        .select(`
            *,
            order_lines (
                *,
                products (
                    product_name, unit
                )
            )
        `)
        .eq('id', id).eq('company_id', companyId)
        .single();
        
    if (orderError || !order) {
        notFound();
    }
    if (order.pos_sale_id) redirect(`/orders/${id}`);

    const activeProducts = products?.filter(p => p.is_active !== false || order.order_lines?.some((line: {product_id:string}) => line.product_id === p.id)) || [];
    
    // 明細データの初期値を組み立てる
    const initialLines = (order.order_lines || [])
        .sort((a: any, b: any) => a.line_no - b.line_no)
        .map((line: any) => ({
            product_id: line.product_id,
            product_name: line.item_name || line.products?.product_name || '',
            unit: line.unit ?? line.products?.unit ?? '',
            quantity: line.quantity,
            unit_price: line.unit_price,
            amount: line.amount,
            tax_rate: line.tax_rate,
            tax_amount: line.tax_amount,
        }));

    return (
        <div className="max-w-4xl mx-auto space-y-6">
            <div className="flex items-center gap-4">
                <Link href={`/orders/${id}`} className="p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600 rounded-lg transition-colors">
                    <ArrowLeft size={20} />
                </Link>
                <div className="flex-1">
                    <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
                        <ShoppingBag size={24} className="text-indigo-600" />
                        受注の編集: {order.order_number}
                    </h1>
                    <p className="text-slate-500 mt-1">受注関連情報や明細を編集します</p>
                </div>
            </div>

            <OrderSaveForm id={id}>
                {/* 基本情報 */}
                <div className="bg-white border border-slate-200 rounded-2xl shadow-sm p-6 space-y-5 mb-6">
                    <h2 className="text-sm font-bold text-slate-500 uppercase tracking-wider pb-3 border-b border-slate-100">基本情報</h2>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="space-y-2">
                            <label className="text-sm font-bold text-slate-700">受注番号</label>
                            <input name="order_number" type="text" readOnly defaultValue={order.order_number} className="w-full bg-slate-100 border border-slate-200 text-slate-500 rounded-lg py-2.5 px-3 outline-none font-mono font-bold cursor-not-allowed" />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-bold text-slate-700">
                                取引先（顧客） <span className="text-rose-500">*</span>
                            </label>
                            <select name="customer_id" required defaultValue={order.customer_id || ''} className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-lg py-2.5 px-3 outline-none focus:bg-white focus:border-indigo-500 focus:ring-2 transition-all font-bold cursor-pointer">
                                <option value="">選択してください</option>
                                {(customers || []).map((c: any) => (
                                    <option key={c.id} value={c.id}>{c.company_name}</option>
                                ))}
                            </select>
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-bold text-slate-700">受注日</label>
                            <input name="order_date" type="date" defaultValue={order.order_date || ''} className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-lg py-2.5 px-3 outline-none focus:bg-white focus:border-indigo-500 focus:ring-2 transition-all font-bold cursor-pointer" />
                        </div>

                        <div className="space-y-2">
                            <label className="text-sm font-bold text-slate-700">希望納品日</label>
                            <input name="delivery_date" type="date" defaultValue={order.delivery_date || ''} className="w-full bg-slate-50 border border-slate-200 text-slate-900 rounded-lg py-2.5 px-3 outline-none focus:bg-white focus:border-indigo-500 focus:ring-2 transition-all font-bold cursor-pointer" />
                        </div>
                        <label className="block space-y-2">
                            <span className="text-sm font-bold text-slate-700">部門</span>
                            <input name="department" type="text" defaultValue={order.department ?? ''} placeholder="例: 営業部" className="w-full rounded-lg border border-slate-200 px-3 py-2.5" />
                        </label>
                    </div>
                </div>

                {/* 明細行（Client Component） */}
                <OrderLinesForm products={activeProducts} initialLines={initialLines} />

                <label className="block space-y-2 mb-6">
                    <span className="text-sm font-bold text-slate-700">備考・メモ</span>
                    <textarea name="notes" rows={3} defaultValue={order.notes ?? ''} className="w-full rounded-lg border border-slate-200 px-3 py-2.5" />
                </label>

                {/* 送信 */}
                <div className="flex justify-end gap-3">
                    <Link href={`/orders/${id}`} className="px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold transition-colors">
                        キャンセル
                    </Link>
                    <button type="submit" className="flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold transition-all shadow-sm shadow-indigo-200 hover:-translate-y-0.5">
                        <Save size={18} />
                        <span>変更を保存</span>
                    </button>
                </div>
            </OrderSaveForm>
        </div>
    );
}
