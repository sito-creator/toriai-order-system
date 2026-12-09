import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './operation-fixture.mjs';

test('quick receiving adds the entered amount and uses the existing concurrency check', async () => {
    const calls = [];
    let error = null;
    const { receiveStock } = await loadModule('app/(dashboard)/pos/operations/actions.ts', {
        'next/cache': { revalidatePath: () => {} },
        'next/navigation': { redirect: url => { throw new Error(new URL(url, 'https://example.test').searchParams.get('message')); } },
        '@/utils/pos-catalog-server': { catalogContext: async manager => {
            assert.equal(manager, true);
            return { db: { rpc: async (name, parameters) => { calls.push({ name, ...parameters }); return { error }; } } };
        } },
    });
    const form = new FormData();
    form.set('product', 'product-id');
    form.set('previous', '7');
    form.set('quantity', '3');
    await assert.rejects(receiveStock(form), /3個の入荷.*10個/);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0])), {
        name: 'pos_adjust_stock', p_product: 'product-id', p_previous: 7,
        p_stock: 10, p_track: true, p_reorder: -1, p_kind: 'receipt', p_note: '3個入荷',
    });
    error = { message: '在庫が更新されました。再読み込みしてください' };
    await assert.rejects(receiveStock(form), /再読み込み/);
    for (const invalid of ['0', '-3', '1.5', 'abc', '999999']) {
        form.set('quantity', invalid);
        await assert.rejects(receiveStock(form), /入荷数|上限/);
    }
    assert.equal(calls.length, 2);
});


test('detailed stock settings accept no note and refresh both inventory views', async () => {
    const refreshed = [];
    let received;
    const { adjustStock } = await loadModule('app/(dashboard)/pos/operations/actions.ts', {
        'next/cache': { revalidatePath: path => refreshed.push(path) },
        'next/navigation': { redirect: url => { throw new Error(new URL(url, 'https://example.test').searchParams.get('message')); } },
        '@/utils/pos-catalog-server': { catalogContext: async () => ({
            db: { rpc: async (_name, parameters) => { received = parameters; return { error: null }; } },
        }) },
    });
    const form = new FormData();
    for (const [key, value] of Object.entries({
        product: 'product-id', previous: '4', stock: '4', reorder: '3', track: 'on', kind: 'adjustment',
    })) form.set(key, value);
    await assert.rejects(adjustStock(form), /在庫設定を保存しました/);
    assert.equal(received.p_stock, 4);
    assert.equal(received.p_reorder, 3);
    assert.equal(received.p_note, '商品詳細から在庫設定を保存');
    assert.deepEqual(refreshed, ['/pos/operations', '/pos']);
});
