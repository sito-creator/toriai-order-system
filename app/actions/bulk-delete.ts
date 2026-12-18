'use server';
import { createClient } from '@/utils/supabase/server';
import { revalidatePath } from 'next/cache';

async function deleteDocuments(kind: string, ids: string[]) {
    if (!Array.isArray(ids) || ids.length > 500 || new Set(ids).size !== ids.length ||
        ids.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) {
        throw new Error('削除対象を確認してください。');
    }
    if (!ids.length) return;
    const db = await createClient();
    const { data, error } = await db.rpc('delete_business_documents', { p_kind: kind, p_ids: ids });
    if (error || data !== ids.length) {
        throw new Error('削除できませんでした。対象の権限・関連データ・POS連携を確認してください。');
    }
    for (const path of [`/${kind}`, '/dashboard', '/journal', ...(kind === 'invoices' ? ['/payments'] : [])]) revalidatePath(path);
}
export async function bulkDeleteOrders(ids: string[]) { return deleteDocuments('orders', ids); }
export async function bulkDeleteQuotes(ids: string[]) { return deleteDocuments('quotes', ids); }
export async function bulkDeleteInvoices(ids: string[]) { return deleteDocuments('invoices', ids); }
export async function bulkDeletePurchases(ids: string[]) { return deleteDocuments('purchases', ids); }
export async function bulkDeletePaymentInvoices(ids: string[]) { return deleteDocuments('invoices', ids); }
