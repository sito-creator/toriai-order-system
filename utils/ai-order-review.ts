export type ParsedOrder = {
    customer_name: string | null; order_date: string | null; delivery_date: string | null;
    total_amount: number | null; confidence: number | null;
    items: {name: string; quantity: number; unit_price: number; amount: number; unit?: string}[];
};
type Customer = {id: string; company_name: string};
export type ReviewProduct = {id: string; product_name: string; product_code: string | null; unit: string | null; tax_rate: number | null; standard_price?: number | null};
const normalized = (s: string) => s.normalize('NFKC').replace(/(株式会社|有限会社|合同会社|（株）|\(株\))/g, '').replace(/\s+/g, '').trim();
export function suggestedCustomer(name: string | null, customers: Customer[]) {
    const key = normalized(name || '');
    if (!key) return '';
    const candidates = customers.filter(c => normalized(c.company_name) === key);
    return candidates.length === 1 ? candidates[0].id : '';
}
export function validOrderDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
}
export function parsedOrder(value: unknown): ParsedOrder {
    const x = value as ParsedOrder;
    if (!x || typeof x !== 'object' || !Array.isArray(x.items) || !x.items.length || x.items.length > 200 ||
        (x.customer_name != null && typeof x.customer_name !== 'string') ||
        [x.order_date,x.delivery_date].some(d => d != null && !validOrderDate(d)) ||
        (x.total_amount != null && (typeof x.total_amount !== 'number' || !Number.isFinite(x.total_amount) || x.total_amount < 0)) ||
        (x.confidence != null && (typeof x.confidence !== 'number' || !Number.isFinite(x.confidence) || x.confidence < 0 || x.confidence > 100))) throw new Error('解析結果の形式を確認できません。');
    const items = x.items.map(item => {
        if (!item || typeof item.name !== 'string' || !item.name.trim() ||
            !Number.isFinite(item.quantity) || item.quantity <= 0 ||
            !Number.isFinite(item.unit_price) || item.unit_price < 0) throw new Error('解析明細の数量・単価を確認できません。');
        return {name: item.name.trim(), quantity: item.quantity, unit_price: item.unit_price,
            amount: item.quantity * item.unit_price, unit: typeof item.unit === 'string' ? item.unit.trim() : ''};
    });
    return {customer_name: x.customer_name?.trim() || null, order_date:x.order_date || null, delivery_date:x.delivery_date || null,
        total_amount:x.total_amount ?? null, confidence:x.confidence ?? null, items};
}
export function reviewLines(result: ParsedOrder, products: ReviewProduct[]) {
    return result.items.map(item => {
        const matches = products.filter(p => p.product_name.normalize('NFKC').trim() === item.name.normalize('NFKC').trim());
        const product = matches.length === 1 ? matches[0] : undefined;
        return {product_id:product?.id || '', product_name:item.name, quantity:item.quantity, unit_price:item.unit_price,
            amount:item.quantity * item.unit_price, unit:item.unit || product?.unit || '',
            tax_rate: product && [0,8,10].includes(Number(product.tax_rate)) && product.tax_rate != null ? Number(product.tax_rate) : -1,
            tax_amount:0};
    });
}
