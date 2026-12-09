import { japanDate } from './business-date';

export type PosTaxRule = { id: string; name: string; rate: number; starts_on: string; ends_on: string | null };

export function effectivePosTaxRate(product: {
    tax_rate?: number | null;
    pos_tax_rules?: PosTaxRule | null;
}, day = japanDate()) {
    const rule = product.pos_tax_rules;
    return rule && rule.starts_on <= day && (!rule.ends_on || day <= rule.ends_on)
        ? Number(rule.rate)
        : Number(product.tax_rate ?? 10);
}
