export const productEditFields = [
    'product_code', 'product_name', 'standard_price', 'price', 'unit', 'tax_rate', 'is_active',
    'category', 'category_id', 'pos_visible', 'pos_favorite', 'pos_sort_order', 'image_path',
] as const;

export function productEditSnapshot(product: Record<string, unknown>) {
    return JSON.stringify(Object.fromEntries(productEditFields
        .filter(field => Object.hasOwn(product, field))
        .map(field => [field, product[field]])));
}

export function readProductEditSnapshot(value: FormDataEntryValue | null): Record<string, string | number | boolean | null> {
    const invalid = () => { throw new Error('編集前の商品情報を確認できません。商品一覧から開き直してください。'); };
    if (typeof value !== 'string' || value.length > 16000) return invalid();
    let snapshot: Record<string, unknown>;
    try { snapshot = JSON.parse(value); } catch { return invalid(); }
    if (!snapshot || Array.isArray(snapshot) || typeof snapshot !== 'object') return invalid();
    const entries = Object.entries(snapshot);
    if (!['product_name','standard_price','unit','tax_rate','is_active'].every(field => Object.hasOwn(snapshot, field))) return invalid();
    if (entries.some(([key,value]) => !(productEditFields as readonly string[]).includes(key) ||
        (value !== null && !['string','number','boolean'].includes(typeof value)) ||
        (typeof value === 'number' && !Number.isFinite(value)))) return invalid();
    return snapshot as Record<string, string | number | boolean | null>;
}
