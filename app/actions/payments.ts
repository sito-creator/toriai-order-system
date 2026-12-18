'use server';

import { createClient } from '@/utils/supabase/server';
import { revalidatePath } from 'next/cache';
import { paymentDate } from '@/utils/payment-date';

export async function updatePaymentMatch(paymentId: string, invoiceId: string) {
    const supabase = await createClient();
    
    // 1. Get the target invoice
    const { data: invoice, error: invoiceError } = await supabase
        .from('invoices')
        .select('*')
        .eq('id', invoiceId)
        .single();
        
    if (invoiceError || !invoice) {
        throw new Error('対象の請求書が見つかりません');
    }
    
    // 2. Fetch the payment to double check
    const { data: payment, error: paymentError } = await supabase
        .from('payments')
        .select('*')
        .eq('id', paymentId)
        .single();
        
    if (paymentError || !payment) {
        throw new Error('対象の入金が見つかりません');
    }

    // Validate before either write; never substitute the invoice date.
    const confirmedDate = paymentDate(payment.payment_date);

    // 3. Update the payment record to link it and update status
    let matchStatus = '消込済';
    if (payment.amount < invoice.total_amount) {
        matchStatus = '一部消込';
    }
    
    const { error: updateError } = await supabase
        .from('payments')
        .update({
            invoice_id: invoiceId,
            customer_id: invoice.customer_id,
            match_status: matchStatus,
        })
        .eq('id', paymentId);
        
    if (updateError) {
        throw new Error('消込処理に失敗しました: ' + updateError.message);
    }
    
    // 4. Update the invoice status as well
    let invoiceStatus = '入金済';
    if (matchStatus === '一部消込') {
        invoiceStatus = '一部入金';
    }
    
    const { error: invoiceUpdateError } = await supabase
        .from('invoices')
        .update({ status: invoiceStatus, payment_date: invoiceStatus === '入金済' ? confirmedDate : null })
        .eq('id', invoiceId);
    if (invoiceUpdateError) throw new Error('請求書の入金状態を更新できませんでした。消込状態を確認してください。');
    
    revalidatePath('/payments');
    revalidatePath('/invoices');
    revalidatePath('/journal');
}
