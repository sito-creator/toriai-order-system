import { createAdminClient } from '@/utils/supabase/admin';
import { createPosCheckout, retrievePosCheckout } from '@/utils/stripe';
import { posPaymentState } from '@/utils/pos';
import { revalidatePath } from 'next/cache';

function checkoutExpiry(seconds: number) {
    return Number.isSafeInteger(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
}

export async function ensurePosCheckout(id: string, companyId: string) {
    const db = createAdminClient();
    const { data: sale, error } = await db.from('pos_sales').select('*').eq('id',id).eq('company_id',companyId).single();
    if (error || !sale || sale.payment_method !== 'card') throw new Error('カード会計がありません。');
    if (sale.status !== 'pending' || sale.stripe_session_id) return sale;
    const { data: access, error: accessError } = await db.rpc('tenant_access_for', { p_company: companyId });
    if (accessError || (access && access !== 'active')) throw new Error('契約状態により新規決済を開始できません。');
    const origin = process.env.NEXT_PUBLIC_APP_URL;
    if (!origin) throw new Error('本番URLが未設定です。');
    const session = await createPosCheckout({ id, amount: sale.total, account: sale.stripe_account_id, origin });
    const { data: updated, error: updateError } = await db.from('pos_sales').update({stripe_session_id:session.id,checkout_url:session.url,stripe_checkout_expires_at:checkoutExpiry(session.expires_at)}).eq('id',id).eq('status','pending').select().single();
    if (updateError) throw new Error('決済URLを保存できません。再試行してください。');
    return updated;
}

export async function syncPosPayment(id: string, companyId: string) {
    const sale = await ensurePosCheckout(id,companyId);
    if (sale.status !== 'pending') return sale;
    const session = await retrievePosCheckout(sale.stripe_session_id,sale.stripe_account_id);
    const target = posPaymentState(session,sale);
    if (!target) {
        if (sale.stripe_checkout_expires_at || !session.expires_at) return sale;
        return { ...sale, stripe_checkout_expires_at: checkoutExpiry(session.expires_at) };
    }
    const { data, error } = await createAdminClient().rpc('pos_transition',{p_id:id,p_company:companyId,p_target:target,p_reason:target==='voided'?'Stripe決済期限切れ':null});
    if (error) throw new Error('決済結果の保存に失敗しました。');
    revalidatePath('/orders');
    revalidatePath('/dashboard');
    return data;
}
