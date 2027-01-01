'use server';
import { createClient } from '@/utils/supabase/server';
import { revalidatePath } from 'next/cache';
import { getCurrentCompanyId } from '@/utils/auth';
import { csvRecords, decodeProductCsv, productCsvRows } from '@/utils/product-csv';
import { contactCsvRows, supplierProductCsvRows } from '@/utils/master-csv';

async function csvFile(form: FormData) {
    const file = form.get('file') as File | null;
    if (!file || typeof file.arrayBuffer !== 'function' || !file.name) throw new Error('CSVファイルが選択されていません');
    return csvRecords(decodeProductCsv(await file.arrayBuffer()));
}

async function importContacts(formData: FormData, table: 'customers' | 'suppliers') {
    const companyId = await getCurrentCompanyId();
    const rows = contactCsvRows(await csvFile(formData), companyId, table);
    const supabase = await createClient();
    const { data, error } = await supabase.from(table).insert(rows).select('id');
    if (error) throw new Error('CSVを保存できませんでした。入力内容と権限をご確認ください。');
    if (!data || data.length !== rows.length) throw new Error('登録件数を確認できませんでした。再取込前に一覧をご確認ください。');
    revalidatePath(`/${table}`);
    return { success: true, count: data.length };
}

export async function importCustomersCsv(formData: FormData) {
    return importContacts(formData, 'customers');
}

export async function importSuppliersCsv(formData: FormData) {
    return importContacts(formData, 'suppliers');
}

export async function importProductsCsv(formData: FormData) {
    const file = formData.get('file') as File;
    if (!file || !file.name) throw new Error('CSVファイルが選択されていません');
    const companyId = await getCurrentCompanyId();
    const dataToInsert = productCsvRows(decodeProductCsv(await file.arrayBuffer()), companyId);
    const supabase = await createClient();
    const {data,error} = await supabase.from('products').insert(dataToInsert).select('id');
    // Return an expected validation failure so production Server Actions do not
    // redact the user-facing explanation as an unexpected server exception.
    if(error?.code==='23505')return {success:false,count:0,error:'同じ会社内で商品コードが既に登録されています。CSVと商品一覧をご確認ください。'};
    if(error)throw new Error('商品CSVを保存できませんでした。入力内容と権限をご確認ください。');
    if(!data || data.length!==dataToInsert.length)throw new Error('商品CSVの登録件数を確認できませんでした。再取込前に商品一覧をご確認ください。');
    revalidatePath('/products');revalidatePath('/pos');revalidatePath('/orders/new');
    return {success:true,count:data.length};
}

export async function importSupplierProductsCsv(formData: FormData) {
    const companyId = await getCurrentCompanyId();
    const rows = await csvFile(formData);
    const supabase = await createClient();
    const [supplierResult, productResult] = await Promise.all([
        supabase.from('suppliers').select('id, company_name').eq('company_id', companyId),
        supabase.from('products').select('id, product_name').eq('company_id', companyId),
    ]);
    if (supplierResult.error || productResult.error) throw new Error('仕入先・商品マスタを取得できませんでした。再度お試しください。');
    const payload = supplierProductCsvRows(rows, companyId, supplierResult.data || [], productResult.data || []);
    // Validate the entire CSV before the single atomic INSERT; never skip bad records.
    const { data, error } = await supabase.from('supplier_products').insert(payload).select('id');
    if (error) throw new Error('仕入先商品CSVを保存できませんでした。入力内容・重複・権限をご確認ください。');
    if (!data || data.length !== payload.length) throw new Error('登録件数を確認できませんでした。再取込前に仕入先商品一覧をご確認ください。');
    revalidatePath('/supplier-products');
    revalidatePath('/purchases/new');
    return { success: true, count: data.length };
}
