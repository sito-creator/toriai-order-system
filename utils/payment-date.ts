/** Accept only an unambiguous Gregorian bank date; never fall back to invoice/today. */
export function paymentDate(value: unknown): string {
    if (typeof value !== 'string') throw new Error('入金日を入力してください。');
    const raw = value.trim();
    const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(raw) || /^(\d{4})(\d{2})(\d{2})$/.exec(raw);
    if (!match) throw new Error('入金日は年月日（例：2026-12-17）で入力してください。');
    const [, y, m, d] = match;
    const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const date = new Date(`${iso}T00:00:00Z`);
    if (Number(y) < 1 || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw new Error('入金日が正しい日付か確認してください。');
    return iso;
}
