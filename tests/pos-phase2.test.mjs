import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { posTotals } from '../utils/pos.ts';

const company = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const owner = '00000000-0000-4000-8000-000000000003';
const member = '00000000-0000-4000-8000-000000000004';
const product = '00000000-0000-4000-8000-000000000005';
const rule = '00000000-0000-4000-8000-000000000006';
const outsider = '00000000-0000-4000-8000-000000000009';
const pending = '00000000-0000-4000-8000-000000000007';

test('Phase 2 tracks inventory, freezes tax at POS checkout and permits late payment settlement', async () => {
    const db = new PGlite();
    try {
        await db.exec(`
            CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
            CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO authenticated;
            CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
            CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT current_setting('role',true) $$;
            CREATE TABLE auth.users(id uuid PRIMARY KEY);
            CREATE TABLE companies(id uuid PRIMARY KEY);
            CREATE TABLE profiles(id uuid PRIMARY KEY, company_id uuid, role text);
            CREATE FUNCTION get_my_company_id() RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER
                AS $$ SELECT company_id FROM public.profiles WHERE id=auth.uid() $$;
            CREATE TABLE products(id uuid PRIMARY KEY, company_id uuid NOT NULL REFERENCES companies(id),
                product_name text, product_code text, is_active boolean, standard_price integer, price integer, stock integer,
                UNIQUE(id,company_id));
            CREATE TABLE purchases(id uuid PRIMARY KEY, company_id uuid);
            ALTER TABLE products ENABLE ROW LEVEL SECURITY;
            CREATE POLICY own_products ON products FOR ALL TO authenticated USING(company_id=get_my_company_id()) WITH CHECK(company_id=get_my_company_id());
            GRANT SELECT,UPDATE ON products TO authenticated;
            GRANT SELECT ON profiles TO authenticated;
            INSERT INTO companies VALUES ('${company}'),('${other}');
            INSERT INTO auth.users VALUES ('${owner}'),('${member}'),('${outsider}');
            INSERT INTO profiles VALUES ('${owner}','${company}','owner'),('${member}','${company}','member'),('${outsider}','${other}','owner');
            INSERT INTO products VALUES ('${product}','${company}','商品','P1',true,100,100,2);
        `);
        for (const name of ['supabase_migration_pos.sql','supabase_migration_pos_payments_inventory.sql','supabase_migration_pos_phase2.sql','supabase_migration_pos_phase2.sql']) {
            await db.exec(await readFile(new URL('../' + name, import.meta.url), 'utf8'));
        }

        const login = async id => {
            await db.exec('reset role');
            await db.query("select set_config('test.uid',$1,false)", [id]);
            await db.exec('set role authenticated');
        };
        const adjust = () => db.query('select pos_adjust_stock($1,2,5,true,7,$2,$3)', [product, 'receipt', '追加入荷']);
        await login(member);
        await assert.rejects(adjust(), /権限/);
        await login(owner);
        await adjust();
        await assert.rejects(adjust(), /在庫が更新/);
        assert.equal((await db.query('select count(*)::int as n from pos_reorder_candidates()')).rows[0].n, 1);
        await db.query(`
            insert into pos_tax_rules(id,company_id,name,rate,starts_on) values($1,$2,'設定税率',14,'2020-01-01')
        `, [rule, company]);
        await db.query('update products set pos_tax_rule_id=$1 where id=$2', [rule, product]);
        await login(member);
        await assert.rejects(db.query('update products set pos_tax_rule_id=null where id=$1', [product]), /管理者権限/);

        await db.exec("reset role; select set_config('test.uid','',false)");
        const lines = [{ product_id: product, name: '商品', price: 100, quantity: 2, tax_rate: 14 }];
        const sale = {
            id: pending, company_id: company, created_by: owner, lines, issuer: {},
            ...posTotals(lines), received: 228, change: 0, payment_method: 'card', status: 'pending',
        };
        await db.query('select pos_create_sale($1::jsonb)', [JSON.stringify(sale)]);
        await db.query('select pos_create_sale($1::jsonb)', [JSON.stringify(sale)]);
        assert.equal((await db.query('select stock from products')).rows[0].stock, 3);
        await db.query("insert into tenant_contracts(company_id,starts_on,ends_on,readonly_after_end) values ($1,'2020-01-01','2020-12-31',true)", [company]);
        await assert.rejects(db.query('select pos_create_sale($1::jsonb)', [
            JSON.stringify({ ...sale, id: '00000000-0000-4000-8000-000000000008' }),
        ]), /新規会計/);
        await db.query("select pos_transition($1,$2,'paid')", [pending, company]);
        const completed = (await db.query('select status,total,lines from pos_sales')).rows[0];
        assert.equal(completed.status, 'paid');
        assert.equal(completed.total, 228);
        assert.equal(completed.lines[0].tax_rate, 14);
        await login(outsider);
        assert.equal((await db.query('select count(*)::int as n from pos_inventory_movements')).rows[0].n, 0);
        assert.equal((await db.query('select count(*)::int as n from pos_tax_rules')).rows[0].n, 0);
        await assert.rejects(adjust(), /在庫が更新/);
        await login(owner);
        assert.equal((await db.query('select my_tenant_access() as mode')).rows[0].mode, 'readonly');
        await assert.rejects(adjust(), /権限/);
        assert.deepEqual((await db.query('select kind,quantity,before_stock,after_stock from pos_inventory_movements order by id')).rows, [
            { kind: 'receipt', quantity: 3, before_stock: 2, after_stock: 5 },
            { kind: 'reservation', quantity: -2, before_stock: 5, after_stock: 3 },
        ]);
        await db.exec('reset role; update tenant_contracts set readonly_after_end=false');
        await login(owner);
        assert.equal((await db.query('select count(*)::int as n from products')).rows[0].n, 0);
    } finally {
        await db.close();
    }
});
