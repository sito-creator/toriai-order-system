import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCurrentCompanyContext } from '@/utils/auth';
import { createAdminClient } from '@/utils/supabase/admin';
import { saveTenantContract } from './actions';

const field = 'block rounded border border-slate-300 bg-white px-3 py-2';

export default async function TenantContractsPage({ searchParams }: {
    searchParams: Promise<{ company?: string; message?: string; search?: string }>;
}) {
    const context = await getCurrentCompanyContext();
    if (!context.isSystemAdmin) notFound();
    const query = await searchParams;
    const db = createAdminClient();
    const id = typeof query.company === 'string' && /^[0-9a-f-]{36}$/i.test(query.company) ? query.company : '';
    const search = typeof query.search === 'string' ? query.search.slice(0, 100).replace(/[%_]/g, '') : '';
    const companiesQuery = db.from('companies').select('id,name').order('name').limit(100);
    const [companies, company, contract, access] = await Promise.all([
        search ? companiesQuery.ilike('name', `%${search}%`) : companiesQuery,
        id ? db.from('companies').select('id,name').eq('id', id).maybeSingle() : Promise.resolve(null),
        id ? db.from('tenant_contracts').select('*').eq('company_id', id).maybeSingle() : Promise.resolve(null),
        id ? db.rpc('tenant_access_for', { p_company: id }) : Promise.resolve(null),
    ]);
    const terms = contract?.data;
    const mode: Record<string, string> = { active: '利用中', readonly: '閲覧専用', suspended: '利用停止' };

    return <section className="space-y-4">
        <h1 className="text-2xl font-bold">テナント契約設定</h1>
        <Link href="/tenants" className="text-indigo-700 underline">テナント一覧へ</Link>
        <form className="flex flex-wrap items-end gap-2">
            <label>会社名<input name="search" className={field} defaultValue={search} /></label>
            <button className="rounded border px-3 py-2">検索</button>
        </form>
        {companies.error && <p role="alert">会社一覧を取得できません。</p>}
        <div className="flex flex-wrap gap-2">{companies.data?.map(item =>
            <Link href={`?company=${item.id}`} aria-current={item.id === id ? 'page' : undefined}
                className="rounded border bg-white px-3 py-2" key={item.id}>{item.name}</Link>
        )}</div>
        {typeof query.message === 'string' && <p role="status">{query.message}</p>}
        {(company?.error || contract?.error || access?.error) && <p role="alert">契約情報を取得できません。</p>}
        {company?.data && !contract?.error && !access?.error && <form action={saveTenantContract} className="space-y-3 rounded-xl border bg-white p-4">
            <h2 className="text-xl font-semibold">{company.data.name}</h2>
            <p>現在の利用状態　{mode[String(access?.data ?? 'active')]}</p>
            <input type="hidden" name="company" value={id} />
            <div className="flex flex-wrap gap-3">
                <label>契約開始日<input className={field} type="date" name="start" required defaultValue={terms?.starts_on ?? ''} /></label>
                <label>契約終了日<input className={field} type="date" name="end" defaultValue={terms?.ends_on ?? ''} /></label>
                <label>利用停止日<input className={field} type="date" name="suspend" defaultValue={terms?.suspend_on ?? ''} /></label>
                <label>データ保管期限<input className={field} type="date" name="retention" defaultValue={terms?.retain_until ?? ''} /></label>
            </div>
            <label className="block"><input type="checkbox" name="readonly" defaultChecked={terms?.readonly_after_end ?? false} /> 契約終了後の会社ユーザーへの閲覧を許可</label>
            <p className="text-sm text-slate-600">利用停止日は日本時間の当日から適用します。保管期限は管理者が参照するために記録します。</p>
            <button className="rounded bg-indigo-700 px-4 py-2 text-white">契約設定を保存</button>
        </form>}
    </section>;
}
