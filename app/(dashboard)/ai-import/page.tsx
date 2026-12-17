import AIImportClient from './import-client';
import { createClient } from '@/utils/supabase/server';
import { getCurrentCompanyId } from '@/utils/auth';

export default async function AIImportPage() {
    const companyId = await getCurrentCompanyId();
    const db = await createClient();
    const [customers, products] = await Promise.all([
        db.from('customers').select('id,company_name').eq('company_id',companyId).order('company_name'),
        db.from('products').select('id,product_name,product_code,standard_price,unit,tax_rate,is_active').eq('company_id',companyId).order('product_name'),
    ]);
    if (customers.error || products.error) throw new Error('顧客・商品を取得できません。再読み込みしてください。');
    return <AIImportClient customers={customers.data||[]} products={(products.data||[]).filter(p=>p.is_active!==false)}/>;
}
