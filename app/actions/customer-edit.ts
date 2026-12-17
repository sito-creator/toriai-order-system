'use server';
import { createClient } from '@/utils/supabase/server';
import { getCurrentCompanyId } from '@/utils/auth';
import { revalidatePath } from 'next/cache';

export async function updateCustomerDetails(id: string, version: number, form: FormData): Promise<{id?: string; error?: string}> {
    try {
        await getCurrentCompanyId();
        if (!Number.isSafeInteger(version) || version < 0) return {error: '顧客情報を再読み込みしてから編集してください。'};
        const values = Object.fromEntries(['company_name','department','contact_name','email','phone','closing_day','payment_terms']
            .map(key => [key, String(form.get(key) || '').trim()]));
        if (!values.company_name) return {error: '会社名・屋号を入力してください。'};
        const db = await createClient();
        const {data, error} = await db.rpc('update_customer_if_current', {p_id: id, p_version: version, p_values: values});
        if (error?.code === '40001') return {error: '他の画面で顧客情報が更新されました。入力内容を控えて再読み込みし、最新の内容に反映してください。'};
        if (error || !data) return {error: '顧客情報を保存できませんでした。入力内容は保持されています。権限と接続状態を確認してください。'};
        for (const path of ['/customers', `/customers/${id}`, `/customers/${id}/edit`]) revalidatePath(path);
        return {id: data};
    } catch { return {error: '顧客情報を保存できませんでした。ログイン状態を確認してください。'}; }
}
