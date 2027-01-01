'use server';

import { createClient } from '@/utils/supabase/server';
import { revalidatePath } from 'next/cache';
import { getCurrentCompanyId } from '@/utils/auth';
import { bankSelectionError } from '@/utils/bank-matching';
import { isPostedInvoice } from '@/utils/accounting-status';
import { paymentDate } from '@/utils/payment-date';

export async function markInvoiceAsPaid(invoiceId: string, date: string) {
    const confirmedDate = paymentDate(date);
    const companyId = await getCurrentCompanyId();
    const supabase = await createClient();
    const { data, error } = await supabase
        .from('invoices')
        .update({ status: '入金済', payment_date: confirmedDate })
        .eq('id', invoiceId).eq('company_id', companyId)
        .in('status', ['発行済', '送付済', '期日超過']).select('id').maybeSingle();
    if (error || !data) throw new Error('入金消込を保存できませんでした。請求書の状態・権限を確認し、再読み込みしてください。');
    for (const path of ['/payments','/invoices',`/invoices/${invoiceId}`,'/journal']) revalidatePath(path);
}

export async function markInvoiceAsUnpaid(invoiceId: string) {
    const companyId = await getCurrentCompanyId();
    const supabase = await createClient();
    const { data, error } = await supabase
        .from('invoices')
        .update({ status: '発行済', payment_date: null })
        .eq('id', invoiceId).eq('company_id', companyId).eq('status','入金済').select('id').maybeSingle();
    if (error || !data) throw new Error('消込取消を保存できませんでした。請求書の状態・権限を確認し、再読み込みしてください。');
    for (const path of ['/payments','/invoices',`/invoices/${invoiceId}`,'/journal']) revalidatePath(path);
}

export async function markPaymentPaid(form: FormData) {
    await markInvoiceAsPaid(String(form.get('invoice_id') || ''), String(form.get('payment_date') || ''));
}
export async function markPaymentUnpaid(form: FormData) {
    await markInvoiceAsUnpaid(String(form.get('invoice_id') || ''));
}

// Validate the whole selection before writing; compare status again at update time.
export async function reconcileBankRows(rows:{invoiceId:string;amount:number;date:string}[]) {
    if(!Array.isArray(rows)||!rows.length||rows.length>1000||rows.some(row=>!row||typeof row.invoiceId!=='string'||!row.invoiceId))throw new Error('消込対象をご確認ください。');
    const invalid=bankSelectionError(rows);
    if(invalid)throw new Error(invalid);
    const confirmedRows=rows.map(row=>({...row,date:paymentDate(row.date)}));
    const companyId=await getCurrentCompanyId();
    const db=await createClient();
    const {data,error}=await db.from('invoices').select('id,total_amount,status').eq('company_id',companyId).in('id',rows.map(row=>row.invoiceId));
    if(error||!data||data.length!==rows.length||data.some(inv=>!isPostedInvoice(inv)||inv.status==='入金済')||bankSelectionError(rows,data))throw new Error('請求書の金額・状態が変わったか、対象を確認できません。再読み込みして選択し直してください。');
    let success=0,failed=0;
    for(const row of confirmedRows){
        const original=data.find(inv=>inv.id===row.invoiceId)!;
        const result=await db.from('invoices').update({status:'入金済',payment_date:row.date}).eq('id',row.invoiceId).eq('company_id',companyId).eq('status',original.status).eq('total_amount',row.amount).select('id').maybeSingle();
        if(result.error||!result.data)failed++;else success++;
    }
    for(const path of ['/payments','/invoices','/journal'])revalidatePath(path);
    return {success,failed};
}
