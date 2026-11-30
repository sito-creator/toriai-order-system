import Link from 'next/link';
import { redirect } from 'next/navigation';
import { japanDate } from '@/utils/business-date';
import { createClient } from '@/utils/supabase/server';

type Query = Record<string, string | string[] | undefined>;
type Row = {
    dimension: string;
    key: string | null;
    label: string;
    net: number;
    tax: number;
    gross: number;
    quantity: number;
    transactions: number;
    reversals: number;
};

const views = [
    ['day', '売上推移'], ['hour', '時間帯別'], ['product', '商品別'],
    ['category', 'カテゴリー別'], ['method', '決済方法別'],
];
const hours = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0'));
const yen = (amount: number) => new Intl.NumberFormat('ja-JP', { style: 'currency', currency: 'JPY' }).format(amount);
const inputClass = 'block w-full rounded-lg border border-slate-300 bg-white p-2';

function dateParameter(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export default async function PosAnalytics({ searchParams }: { searchParams: Promise<Query> }) {
    const query = await searchParams;
    const param = (key: string) => typeof query[key] === 'string' ? query[key].trim() : '';
    const today = japanDate();
    const todayUtc = new Date(today);
    const dayOffset = (days: number) => new Date(todayUtc.getTime() + days * 86_400_000).toISOString().slice(0, 10);
    const weekday = (todayUtc.getUTCDay() + 6) % 7;
    const monthStart = today.slice(0, 8) + '01';
    const lastMonthEnd = new Date(Date.parse(monthStart) - 86_400_000).toISOString().slice(0, 10);
    const presets = [
        ['本日', today, today], ['昨日', dayOffset(-1), dayOffset(-1)],
        ['今週', dayOffset(-weekday), today], ['先週', dayOffset(-weekday - 7), dayOffset(-weekday - 1)],
        ['今月', monthStart, today], ['先月', lastMonthEnd.slice(0, 8) + '01', lastMonthEnd],
        ['今年', today.slice(0, 4) + '-01-01', today],
    ];
    const start = param('start') || monthStart;
    const end = param('end') || today;
    const hour = param('hour');
    const product = param('product').slice(0, 120);
    const category = param('category').slice(0, 120);
    const productId = param('productId').slice(0, 200);
    const method = param('method');
    const view = views.some(([key]) => key === param('view')) ? param('view') : 'day';
    const valid = dateParameter(start) && dateParameter(end) && start <= end
        && Date.parse(end) - Date.parse(start) <= 365 * 86_400_000;
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    if (!user) redirect('/login');
    const { data, error } = valid ? await db.rpc('pos_sales_analytics', {
        p_start: start, p_end: end, p_hour: hours.includes(hour) ? Number(hour) : null,
        p_product: product || null, p_category: category || null, p_product_id: productId || null,
        p_method: ['cash', 'card'].includes(method) ? method : null,
    }) : { data: null, error: null };
    const rows: Row[] = data ?? [];
    const summary = rows.find(row => row.dimension === 'summary');
    const results = rows.filter(row => row.dimension === view);
    if (view === 'hour' && !hour && summary) {
        for (const label of hours) {
            if (!results.some(row => row.label === label)) results.push({
                dimension: 'hour', key: label, label, net: 0, tax: 0, gross: 0, quantity: 0, transactions: 0, reversals: 0,
            });
        }
    }
    results.sort((a, b) => ['day', 'hour'].includes(view) ? a.label.localeCompare(b.label) : b.gross - a.gross);
    const maximum = results.reduce((highest, row) => Math.max(highest, Math.abs(row.gross)), 1);
    const href = (tab: string, categoryFilter = category, from = start, to = end, selectedProduct = productId) => '/pos/analytics?' + new URLSearchParams({
        start: from, end: to, hour, product, category: categoryFilter, method, view: tab, productId: selectedProduct,
    }).toString();

    return <section className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold">POS売上分析</h1>
            <Link href="/pos" className="text-indigo-700 underline">POSレジへ</Link>
        </div>
        <nav aria-label="集計期間の選択肢" className="flex flex-wrap gap-2">
            {presets.map(([label, from, to]) => <Link key={label} href={href(view, category, from, to)}
                className="rounded-lg border bg-white px-3 py-1.5 text-sm">{label}</Link>)}
        </nav>
        {productId && <p>商品を指定して表示中 <Link href={href(view, category, start, end, '')} className="ml-2 underline">商品指定を解除</Link></p>}
        <form action="/pos/analytics" className="grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-2 xl:grid-cols-3">
            <input type="hidden" name="view" value={view} />
            <input type="hidden" name="productId" value={productId} />
            <label>開始日（日本時間）<input required type="date" className={inputClass} name="start" defaultValue={start} /></label>
            <label>終了日（日本時間）<input required type="date" className={inputClass} name="end" defaultValue={end} /></label>
            <label>時間帯<select name="hour" className={inputClass} defaultValue={hour}><option value="">すべて</option>{hours.map(value => <option key={value} value={value}>{value}時台</option>)}</select></label>
            <label>商品名・コード<input name="product" maxLength={120} className={inputClass} defaultValue={product} /></label>
            <label>カテゴリー名<input name="category" maxLength={120} className={inputClass} defaultValue={category} /></label>
            <label>支払方法<select name="method" className={inputClass} defaultValue={method}><option value="">すべて</option><option value="cash">現金</option><option value="card">カード</option></select></label>
            <div className="flex flex-wrap items-center gap-4">
                <button type="submit" className="rounded-lg bg-indigo-700 px-4 py-2 text-white">集計する</button>
                <Link href="/pos/analytics" className="underline">リセット</Link>
            </div>
        </form>
        {!valid && <p role="alert">開始日と終了日を確認し、366日以内の期間を指定してください。</p>}
        {error && <p role="alert">売上を取得できませんでした。時間をおいて再試行してください。</p>}
        {valid && !error && <>
            <p className="text-sm text-slate-600">売上には現金取消を取消日に反映します。カード返金は集計対象外です。</p>
            <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                    ['税込売上', yen(summary?.gross ?? 0)], ['税抜売上', yen(summary?.net ?? 0)],
                    ['消費税', yen(summary?.tax ?? 0)], ['会計件数', summary?.transactions ?? 0],
                    ['販売数量（取消差引）', summary?.quantity ?? 0], ['現金取消額', yen(summary?.reversals ?? 0)],
                    ['平均客単価', summary?.transactions ? yen(summary.gross / summary.transactions) : '—'],
                    ...['現金', 'カード'].map(label => [label + '売上', yen(rows.find(row => row.dimension === 'method' && row.label === label)?.gross ?? 0)]),
                ].map(([label, value]) => <div key={label} className="rounded-xl border bg-white p-4"><dt>{label}</dt><dd className="mt-1 text-xl font-bold">{value}</dd></div>)}
            </dl>
            <nav aria-label="分析の切り口" className="flex flex-wrap gap-2">{views.map(([key, label]) => <Link
                key={key} href={href(key)} aria-current={key === view ? 'page' : undefined}
                className={key === view ? 'rounded-lg bg-indigo-700 px-4 py-2 text-white' : 'rounded-lg border bg-white px-4 py-2'}>{label}</Link>)}</nav>
            {results.length === 0 ? <p>条件に該当する取引はありません。</p> : <div className="overflow-x-auto rounded-xl border bg-white">
                <table className="w-full text-left text-sm">
                    <thead className="bg-slate-100"><tr>{['項目', '税込売上', '税抜売上', '消費税', '販売数量', '会計件数', '平均客単価'].map(label => <th key={label} scope="col" className="whitespace-nowrap p-3">{label}</th>)}</tr></thead>
                    <tbody>{results.map(row => {
                        const name = row.label;
                        return <tr key={row.key} className="border-t">
                            <th scope="row" className="p-3">{view === 'category' ? <Link href={href('product', name)} className="text-indigo-700 underline">{name}</Link> : view === 'product' && row.key ? <Link href={href('day', category, start, end, row.key)} className="text-indigo-700 underline">{name}</Link> : /^\d\d$/.test(name) && view === 'hour' ? name + '時台' : name}</th>
                            <td className="min-w-32 whitespace-nowrap p-3">{yen(row.gross)}<div aria-hidden="true" className={row.gross < 0 ? 'mt-1 h-1 rounded bg-rose-500' : 'mt-1 h-1 rounded bg-indigo-500'} style={{ width: (100 * Math.abs(row.gross) / maximum) + '%' }} /></td>
                            <td className="whitespace-nowrap p-3">{yen(row.net)}</td><td className="whitespace-nowrap p-3">{yen(row.tax)}</td>
                            <td className="p-3">{row.quantity}</td><td className="p-3">{row.transactions}</td>
                            <td className="whitespace-nowrap p-3">{row.transactions ? yen(row.gross / row.transactions) : '—'}</td>
                        </tr>;
                    })}</tbody>
                </table>
            </div>}
        </>}
    </section>;
}
