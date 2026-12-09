'use server';

import { redirect } from 'next/navigation';
import { getCurrentCompanyContext } from '@/utils/auth';
import { createAdminClient } from '@/utils/supabase/admin';

export async function saveTenantContract(form: FormData) {
    const context = await getCurrentCompanyContext();
    if (!context.isSystemAdmin) throw new Error('システム管理者のみ設定できます。');

    const value = (key: string) => String(form.get(key) ?? '').trim();
    const companyId = value('company');
    const start = value('start');
    const end = value('end');
    const suspend = value('suspend');
    const retention = value('retention');
    const date = (input: string) => /^\d{4}-\d{2}-\d{2}$/.test(input);
    const valid = /^[0-9a-f-]{36}$/i.test(companyId) && date(start)
        && (!end || (date(end) && end >= start))
        && (!suspend || date(suspend))
        && (!retention || (date(retention) && end && retention >= end));
    let message = '会社、契約期間、保管期限を確認してください。';
    if (valid) {
        const { error } = await createAdminClient().from('tenant_contracts').upsert({
            company_id: companyId, starts_on: start, ends_on: end || null,
            suspend_on: suspend || null, retain_until: retention || null,
            readonly_after_end: form.get('readonly') === 'on',
        }, { onConflict: 'company_id' });
        message = error ? '契約設定を保存できませんでした。' : '契約設定を保存しました。';
    }
    redirect('/tenants/contracts?' + new URLSearchParams({ company: companyId, message }).toString());
}
