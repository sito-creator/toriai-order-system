'use server';

import { redirect } from 'next/navigation';
import { catalogContext } from '@/utils/pos-catalog-server';

function text(form: FormData, key: string) {
    return String(form.get(key) ?? '').trim();
}

function finish(message: string): never {
    redirect('/pos/operations?' + new URLSearchParams({ message }).toString());
}

export async function adjustStock(form: FormData) {
    const { db } = await catalogContext(true);
    const previous = text(form, 'previous');
    const reorder = text(form, 'reorder');
    const stock = text(form, 'stock');
    if (!stock) finish('在庫数を入力してください。');
    const { error } = await db.rpc('pos_adjust_stock', {
        p_product: text(form, 'product'),
        p_previous: previous === '' ? null : Number(previous),
        p_stock: Number(stock), p_reorder: reorder === '' ? null : Number(reorder),
        p_track: form.get('track') === 'on', p_kind: text(form, 'kind'), p_note: text(form, 'note'),
        p_purchase: text(form, 'purchase') || null,
    });
    finish(error?.message ?? '在庫設定を保存しました。');
}

export async function createTaxRule(form: FormData) {
    const { db, companyId } = await catalogContext(true);
    const rate = text(form, 'rate');
    if (!/^\d{1,3}$/.test(rate) || Number(rate) > 100) finish('税率は0〜100の整数で入力してください。');
    const { error } = await db.from('pos_tax_rules').insert({
        company_id: companyId, name: text(form, 'name'), rate: Number(rate),
        starts_on: text(form, 'start'), ends_on: text(form, 'end') || null,
    });
    finish(error ? '税率を保存できません。名称、適用期間、契約状態をご確認ください。' : '税率を追加しました。');
}

export async function setProductTaxRule(form: FormData) {
    const { db, companyId } = await catalogContext(true);
    const { data, error } = await db.from('products').update({ pos_tax_rule_id: text(form, 'rule') || null })
        .eq('company_id', companyId).eq('id', text(form, 'product')).select('id').maybeSingle();
    finish(error || !data ? '商品の税率を変更できませんでした。' : '商品に税率を設定しました。');
}
