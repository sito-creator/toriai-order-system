import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('POS analytics counts sales once, preserves tax rounding, and records cancellations on their own day', async () => {
    const db = new PGlite();
    try {
        await db.exec(`
            create role anon;
            create role authenticated;
            create function get_my_company_id() returns integer language sql stable as $$ select 1 $$;
            create table pos_sales (
                id integer primary key, company_id integer, payment_method text, status text,
                created_at timestamptz, paid_at timestamptz, voided_at timestamptz, lines jsonb
            );
            alter table pos_sales enable row level security;
            create policy company_sales on pos_sales for select to authenticated using (company_id = get_my_company_id());
            grant select on pos_sales to authenticated;
        `);
        const migration = await readFile(new URL('../supabase_migration_pos_analytics.sql', import.meta.url), 'utf8');
        await db.exec(migration);
        await db.exec(migration);
        const lines = [
            { product_id: 'a', name: 'A', price: 15, quantity: 1, tax_rate: 10, category_name: '店販' },
            { product_id: 'a', name: 'A', price: 15, quantity: 1, tax_rate: 10, category_name: '店販' },
            { product_id: 'b', name: 'B', price: 10, quantity: 1, tax_rate: 8 },
        ];
        await db.query(`
            insert into pos_sales (id, company_id, payment_method, status, created_at, paid_at, voided_at, lines) values
              (1, 1, 'cash', 'voided', '2026-11-29 14:58Z', '2026-11-29 14:59Z', '2026-11-29 15:01Z', $1),
              (2, 1, 'card', 'pending', '2026-11-29 14:00Z', null, null, $1),
              (3, 1, 'card', 'voided', '2026-11-29 14:00Z', null, '2026-11-29 15:00Z', $1),
              (4, 2, 'cash', 'paid', '2026-11-29 14:00Z', '2026-11-29 14:00Z', null, $1),
              (5, 1, 'card', 'paid', '2026-11-29 14:00Z', '2026-11-29 15:00Z', null, $1)
        `, [JSON.stringify(lines)]);
        await db.exec('set role authenticated');
        async function analytics(start, end, hour = null, product = null, category = null, method = null) {
            const { rows } = await db.query('select pos_sales_analytics($1,$2,$3,$4,$5,$6) as result',
                [start, end, hour, product, category, method]);
            return rows[0].result;
        }
        const find = (rows, dimension, label) => rows.find(row => row.dimension === dimension && row.label === label);
        const firstDay = await analytics('2026-11-29', '2026-11-29', 23, 'A', '店販', 'cash');
        assert.deepEqual(find(firstDay, 'summary', '合計'), {
            dimension: 'summary', key: null, label: '合計', net: 30, tax: 3, gross: 33, quantity: 2, transactions: 1, reversals: 0,
        });
        const secondDay = await analytics('2026-11-30', '2026-11-30');
        assert.equal(find(secondDay, 'method', '現金').gross, -43);
        assert.equal(find(secondDay, 'method', '現金').transactions, 0);
        assert.equal(find(secondDay, 'hour', '時刻不明').gross, 43);
        assert.equal(find(secondDay, 'summary', '合計').transactions, 1);
        assert.ok(find(secondDay, 'category', '記録なし'));
        await db.exec("reset role; update pos_sales set stripe_completed_at = '2026-11-29 14:55Z' where id = 5; set role authenticated;");
        const confirmed = await analytics('2026-11-29', '2026-11-29', 23, null, null, 'card');
        assert.equal(find(confirmed, 'hour', '23').gross, 43);
        assert.deepEqual(await analytics('2026-11-30', '2026-11-30', null, null, null, 'card'), []);
        await db.exec('reset role;');
        await db.query(`
            insert into pos_sales (id, company_id, payment_method, status, created_at, paid_at, lines)
            select id, 1, 'cash', 'paid', '2026-12-01 00:00Z', '2026-12-01 00:00Z', $1
            from generate_series(100, 500) as id
        `, [JSON.stringify([{ ...lines[0], name: 'A 改名' }])]);
        await db.exec('set role authenticated;');
        const month = await analytics('2026-11-29', '2026-12-01');
        assert.equal(find(month, 'summary', '合計').transactions, 403);
        assert.equal(find(month, 'product', 'A 改名').transactions, 403);
        assert.equal(find(month, 'product', 'A'), undefined);
        assert.deepEqual(await analytics('2024-11-29', '2026-12-01'), []);
        await db.exec('reset role; set role anon;');
        await assert.rejects(analytics('2026-11-29', '2026-11-30'), /permission denied/);
    } finally {
        await db.close();
    }
});
