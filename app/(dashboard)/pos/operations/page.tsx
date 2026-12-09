import Link from 'next/link';
import { catalogContext } from '@/utils/pos-catalog-server';
import { adjustStock, createTaxRule, receiveStock, setProductTaxRule } from './actions';

const labels: Record<string, string> = {
    opening: '初期在庫', sale: 'POS販売', reservation: 'カード決済の引当', release: '引当解除',
    void: '販売取消', adjustment: '手動調整', count: '棚卸', receipt: '仕入・入荷', return: '返品',
};
const field = 'rounded border border-slate-300 bg-white px-2 py-1';
const submit = 'rounded bg-indigo-700 px-3 py-2 text-sm text-white';
const dateTime = new Intl.DateTimeFormat('ja-JP', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Tokyo',
});
const PAGE_SIZE = 30;
type StockItem = {
    id: string; product_name: string; product_code: string | null; stock: number | null;
    track_inventory: boolean; reorder_point: number | null; pos_tax_rule_id: string | null;
};

export default async function OperationsPage({ searchParams }: {
    searchParams: Promise<{ message?: string; page?: string; stock?: string }>;
}) {
    const { db, companyId, canManage } = await catalogContext();
    const query = await searchParams;
    const page = Math.max(1, Math.min(10000, Number.parseInt(query.page ?? '', 10) || 1));
    const onlyShort = query.stock === 'short';
    const [products, history, rules, access, shortages, purchases] = await Promise.all([
        db.from('products').select('id,product_name,product_code,stock,track_inventory,reorder_point,pos_tax_rule_id', { count: 'exact' })
            .eq('company_id', companyId).eq('is_active', true).order('product_name').order('id')
            .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1),
        db.from('pos_inventory_movements').select('*').eq('company_id', companyId)
            .order('occurred_at', { ascending: false }).order('id', { ascending: false }).limit(100),
        db.from('pos_tax_rules').select('*').eq('company_id', companyId).order('starts_on', { ascending: false }),
        db.rpc('my_tenant_access'),
        db.rpc('pos_reorder_candidates', { p_offset: (page - 1) * PAGE_SIZE, p_limit: PAGE_SIZE }),
        db.from('purchases').select('id,purchase_number').eq('company_id', companyId)
            .order('created_at', { ascending: false }).limit(30),
    ]);
    const editable = canManage && access.data === 'active';
    const items: StockItem[] = (onlyShort ? shortages.data : products.data) ?? [];
    const more = onlyShort ? items.length === PAGE_SIZE : page * PAGE_SIZE < (products.count ?? 0);

    return <div className="space-y-6">
        <div>
            <h1 className="text-2xl font-bold">在庫・POS税率</h1>
            <div className="mt-2 flex flex-wrap gap-4">
                <Link href="/pos" className="text-indigo-700 underline">POSレジ</Link>
                <Link href="/purchases" className="text-indigo-700 underline">発注一覧</Link>
                <Link href="/purchases/new" className="text-indigo-700 underline">新規発注</Link>
            </div>
        </div>
        {typeof query.message === 'string' && <p role="status" className="rounded border bg-white p-3">{query.message}</p>}
        <section className="space-y-4 rounded-xl border bg-white p-4">
            <h2 className="text-lg font-semibold">商品在庫</h2>
            <div className="flex flex-wrap gap-4">
                <Link href="/pos/operations" className="underline" aria-current={!onlyShort ? 'page' : undefined}>全商品</Link>
                <Link href="/pos/operations?stock=short" className="underline" aria-current={onlyShort ? 'page' : undefined}>発注点未満</Link>
            </div>
            {(onlyShort ? shortages.error : products.error) ? <p role="alert">商品在庫を取得できません。</p>
                : !items.length ? <p>該当商品はありません。</p> : items.map(item => <div key={item.id} className="space-y-2 border-t pt-3">
                    <p className="font-medium">{item.product_name}{item.product_code && `（${item.product_code}）`}</p>
                    <p className="text-sm text-slate-600">販売可能数 <strong>{item.stock ?? 0}</strong> ／ 発注点 {item.reorder_point ?? '未設定'}</p>
                    {editable && <form action={receiveStock} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="product" value={item.id} />
                        <input type="hidden" name="previous" value={item.stock ?? ''} />
                        <label className="text-sm">入荷数<input className={field + ' block w-28'} name="quantity" type="number" inputMode="numeric" min={1} max={999999} required /></label>
                        <button className={submit}>入荷を登録</button>
                        {!item.track_inventory && <p className="basis-full text-sm text-slate-600">入荷を登録すると在庫管理が有効になります。</p>}
                    </form>}
                    <details className="space-y-3">
                        <summary className="w-fit cursor-pointer text-sm text-indigo-700">商品詳細・在庫設定</summary>
                        <Link className="text-sm text-indigo-700 underline" href={`/pos/analytics?productId=${item.id}`}>販売実績</Link>
                        {editable && <form key={`${item.stock}-${item.reorder_point}-${item.track_inventory}`} action={adjustStock} className="flex flex-wrap items-end gap-2">
                            <input type="hidden" name="product" value={item.id} />
                            <input type="hidden" name="previous" value={item.stock ?? ''} />
                            <label className="text-sm">調整後の販売可能数<input className={field + ' block w-28'} name="stock" type="number" min={0} max={999999} required defaultValue={item.stock ?? 0} /></label>
                            <label className="text-sm">発注点<input className={field + ' block w-24'} name="reorder" type="number" min={0} max={999999} defaultValue={item.reorder_point ?? ''} /></label>
                            <label className="text-sm">変動区分<select className={field + ' block'} name="kind">
                                {['adjustment','count','receipt','return'].map(kind => <option value={kind} key={kind}>{labels[kind]}</option>)}
                            </select></label>
                            <label className="text-sm">関連発注<select className={field + ' block'} name="purchase">
                                <option value="">未指定</option>{(purchases.data ?? []).map(p => <option key={p.id} value={p.id}>{p.purchase_number || p.id}</option>)}
                            </select></label>
                            <label className="text-sm">備考（任意）<input className={field + ' block'} name="note" maxLength={500} /></label>
                            <label className="self-center text-sm"><input type="checkbox" name="track" defaultChecked={item.track_inventory} /> 在庫管理する</label>
                            <button className={submit}>保存</button>
                        </form>}
                        {editable && !rules.error && <form key={item.pos_tax_rule_id ?? 'default'} action={setProductTaxRule} className="flex flex-wrap items-end gap-2">
                            <input type="hidden" name="product" value={item.id} />
                            <label className="text-sm">POSの適用税率<select className={field + ' block'} name="rule" defaultValue={item.pos_tax_rule_id ?? ''}>
                                <option value="">商品マスターの税率</option>
                                {(rules.data ?? []).map(rule => <option key={rule.id} value={rule.id}>{rule.name} ({rule.rate}%)</option>)}
                            </select></label>
                            <button className={submit}>税率を設定</button>
                        </form>}
                    </details>
                </div>)}
            <nav className="flex gap-4" aria-label="商品一覧のページ">
                {page > 1 && <Link className="underline" href={`?page=${page - 1}&stock=${onlyShort ? 'short' : 'all'}`}>前へ</Link>}
                {more && <Link className="underline" href={`?page=${page + 1}&stock=${onlyShort ? 'short' : 'all'}`}>次へ</Link>}
            </nav>
        </section>
        <section className="space-y-4 rounded-xl border bg-white p-4">
            <h2 className="text-lg font-semibold">在庫変動履歴（直近100件）</h2>
            {history.error ? <p role="alert">履歴を取得できません。</p> : !history.data?.length ? <p>記録された在庫変動はありません。</p> :
                <div className="overflow-x-auto"><table className="w-full text-left text-sm">
                    <thead><tr>{['日時（日本時間）','商品','区分','増減','変更前 → 変更後','関連取引','担当者ID','備考'].map(title => <th key={title} className="p-2">{title}</th>)}</tr></thead>
                    <tbody>{history.data.map(row => <tr key={row.id} className="border-t">
                        <td className="whitespace-nowrap p-2">{dateTime.format(new Date(row.occurred_at))}</td><td>{row.product_name} {row.product_code}</td>
                        <td>{labels[row.kind] ?? row.kind}</td><td>{row.quantity}</td><td>{row.before_stock} → {row.after_stock}</td>
                        <td>{row.related_id ? row.kind === 'receipt' ? <Link className="underline" href={`/purchases/${row.related_id}`}>発注を見る</Link> : row.related_id : '—'}</td>
                        <td>{row.operator_id ?? '—'}</td><td>{row.note ?? '—'}</td>
                    </tr>)}</tbody>
                </table></div>}
        </section>
        <section className="space-y-4 rounded-xl border bg-white p-4">
            <h2 className="text-lg font-semibold">POS税率マスター</h2>
            <p className="text-sm">期間内は商品に指定したPOS税率を適用します。期間外は商品マスターの税率を使用します。</p>
            {rules.error && <p role="alert">税率を取得できません。</p>}
            <ul className="space-y-1">{(rules.data ?? []).map(rule => <li key={rule.id}>{rule.name} {rule.rate}% ／ {rule.starts_on} ～ {rule.ends_on ?? '期限なし'}</li>)}</ul>
            {editable && <form action={createTaxRule} className="flex flex-wrap items-end gap-3">
                <label className="text-sm">名称<input className={field + ' block'} name="name" required maxLength={80} /></label>
                <label className="text-sm">税率（%）<input className={field + ' block w-24'} name="rate" required type="number" min={0} max={100} /></label>
                <label className="text-sm">適用開始日<input className={field + ' block'} name="start" type="date" required /></label>
                <label className="text-sm">適用終了日<input className={field + ' block'} name="end" type="date" /></label>
                <button className={submit}>税率を追加</button>
            </form>}
        </section>
    </div>;
}
