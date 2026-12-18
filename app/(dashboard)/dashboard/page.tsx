import { isRecognizedPurchase } from '@/utils/purchase-status';
import { createClient } from '@/utils/supabase/server';
import { getCurrentCompanyId } from '@/utils/auth';
import { redirect } from 'next/navigation';
import DashboardClient from './dashboard-client';
import { isRecognizedOrder } from '@/utils/order-sales';

export default async function DashboardPage() {
    const supabase = await createClient();
    let companyId: string | null = null;
    try {
        companyId = await getCurrentCompanyId();
    } catch {
        // 認証エラー
    }
    if (!companyId) {
        redirect('/login');
    }

    // 全受注データ（created_at, total_amount, status, source_type を取得）
    // These independent company-scoped reads should share a single network wait.
    const [{ data: allOrders }, { data: allPurchases }, { data: allInvoices },
        { count: customerCount }, { count: productCount }] = await Promise.all([
        supabase
        .from('orders')
        .select('id, created_at, order_date, delivery_date, total_amount, status, order_number, source_type, customer_id, customers ( company_name )')
        .eq('company_id', companyId)
        .order('created_at', { ascending: false }),

    // 全発注データ
        supabase
        .from('purchases')
        .select('id, created_at, total_amount, status')
        .eq('company_id', companyId),

    // 全請求書データ
        supabase
        .from('invoices')
        .select('id, created_at, total_amount, status')
        .eq('company_id', companyId),

    // 顧客数
        supabase
        .from('customers')
        .select('*', { count: 'exact', head: true })
        .eq('company_id', companyId),

    // 商品数
        supabase
        .from('products')
        .select('*', { count: 'exact', head: true })
        .eq('company_id', companyId),
    ]);

    // Supabase の結合結果は型定義上配列になる場合があるため、画面用に単一の顧客へ正規化する。
    const orders = (allOrders || []).filter(isRecognizedOrder).map((order) => ({
        ...order,
        customers: Array.isArray(order.customers) ? order.customers[0] || null : order.customers,
    }));

    return (
        <DashboardClient
            orders={orders}
            purchases={(allPurchases || []).filter(isRecognizedPurchase)}
            invoices={allInvoices || []}
            customerCount={customerCount || 0}
            productCount={productCount || 0}
        />
    );
}
