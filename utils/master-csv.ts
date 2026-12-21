type Master = { id: string; company_name?: string; product_name?: string };

function table(rows: string[][]) {
    if (rows.length < 2) throw new Error('登録するデータがありません。');
    const headers = rows[0].map(value => value.normalize('NFKC').trim().toLowerCase());
    const column = (names: string[], required = false) => {
        const found = headers.flatMap((value, index) => names.includes(value) ? [index] : []);
        if (found.length > 1) throw new Error(`「${names[0]}」の列が重複しています。`);
        if (!found.length && required) throw new Error(`「${names[0]}」列が必要です。`);
        return found[0] ?? -1;
    };
    const records = rows.slice(1).map((row, index) => {
        if (row.length !== headers.length) throw new Error(`${index + 2}行目の列数が見出しと一致しません。`);
        return { line: index + 2, get: (col: number) => col < 0 ? '' : row[col].trim() };
    });
    return { column, records };
}

export function contactCsvRows(rows: string[][], companyId: string, kind: 'customers' | 'suppliers') {
    if (!companyId) throw new Error('所属会社を確認できません。');
    const { column, records } = table(rows);
    const name = column(['会社名', '企業名', 'company_name'], true);
    const dept = column(['部署名', 'department']), contact = column(['担当者', '担当者名', 'contact_name']);
    const email = column(['メール', 'メールアドレス', 'email']), phone = column(['電話', '電話番号', 'phone']);
    const closing = kind === 'customers' ? column(['締日', '請求締日', 'closing_day']) : -1;
    const payment = column(['支払条件', '支払', 'payment_terms']);
    return records.map(({ line, get }) => {
        if (!get(name)) throw new Error(`${line}行目の会社名を入力してください。`);
        if (get(email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(get(email))) throw new Error(`${line}行目のメールアドレスをご確認ください。`);
        return {
            company_id: companyId, company_name: get(name), department: get(dept) || null,
            contact_name: get(contact) || null, email: get(email) || null, phone: get(phone) || null,
            payment_terms: get(payment) || null,
            ...(kind === 'customers' ? { closing_day: get(closing) || null } : {}),
        };
    });
}

function integer(raw: string, label: string, line: number, minimum: number) {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(raw)) throw new Error(`${line}行目の${label}は${minimum}以上の整数で入力してください。`);
    const value = Number(raw.replaceAll(',', ''));
    if (!Number.isSafeInteger(value) || value < minimum) throw new Error(`${line}行目の${label}を確認してください。`);
    return value;
}

function uniqueMaster(items: Master[], field: 'company_name' | 'product_name', name: string, label: string, line: number) {
    const matches = items.filter(item => item[field]?.trim() === name);
    if (matches.length !== 1) throw new Error(`${line}行目の${label}が${matches.length ? '複数あるため特定できません' : 'マスタに見つかりません'}。マスタを確認してください。`);
    return matches[0].id;
}

export function supplierProductCsvRows(rows: string[][], companyId: string, suppliers: Master[], products: Master[]) {
    if (!companyId) throw new Error('所属会社を確認できません。');
    const { column, records } = table(rows);
    const supplier = column(['仕入先', '仕入先名', '発注先', 'supplier'], true);
    const product = column(['商品名', '商品', 'product', 'product_name']);
    const code = column(['仕入先商品コード', '商品コード', 'supplier_product_code']);
    const name = column(['仕入先商品名', 'supplier_product_name']);
    const price = column(['仕入単価', '仕入価格', '単価', 'purchase_price'], true);
    const quantity = column(['最小発注数', '最低発注数', 'min_order_qty']);
    const unit = column(['単位', 'unit']), lead = column(['リードタイム', '納期', 'lead_time_days']);
    return records.map(({ line, get }) => {
        if (!get(supplier)) throw new Error(`${line}行目の仕入先を入力してください。`);
        if (!get(product) && !get(name)) throw new Error(`${line}行目の商品名または仕入先商品名を入力してください。`);
        return {
            company_id: companyId,
            supplier_id: uniqueMaster(suppliers, 'company_name', get(supplier), '仕入先', line),
            product_id: get(product) ? uniqueMaster(products, 'product_name', get(product), '商品', line) : null,
            supplier_product_code: get(code) || null, supplier_product_name: get(name) || get(product),
            purchase_price: integer(get(price), '仕入単価', line, 0),
            min_order_qty: get(quantity) ? integer(get(quantity), '最小発注数', line, 1) : 1,
            unit: get(unit) || '個',
            lead_time_days: get(lead) ? integer(get(lead), 'リードタイム', line, 0) : null,
        };
    });
}
