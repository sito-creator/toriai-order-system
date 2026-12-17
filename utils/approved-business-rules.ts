export function validBusinessDate(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.slice(0, 4) === '0000') return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function invoiceDateError(issueDate: unknown, dueDate: unknown): string | null {
    if (!validBusinessDate(issueDate) || !validBusinessDate(dueDate)) return '請求日と支払期日を正しい日付で入力してください。';
    return dueDate < issueDate ? '支払期日は請求日以降の日付にしてください。' : null;
}

export function belowMinimum(quantity: number, minimum: unknown): boolean {
    const min = Number(minimum);
    return Number.isFinite(quantity) && quantity > 0 && Number.isFinite(min) && min > 0 && quantity < min;
}

export type OrderDateBasis = 'order_date' | 'created_at' | 'delivery_date';
export function orderAggregationDate(order: { created_at: string; order_date?: string | null; delivery_date?: string | null }, basis: OrderDateBasis): string | null {
    const value = order[basis];
    if (basis !== 'created_at') return validBusinessDate(value) ? value : null;
    const date = new Date(value || '');
    if (!Number.isFinite(date.getTime())) return null;
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
