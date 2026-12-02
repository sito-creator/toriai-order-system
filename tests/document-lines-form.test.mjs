import assert from 'node:assert/strict';
import { hooks, loadModule, nodes } from './operation-fixture.mjs';
import * as prices from '../utils/product-price.ts';
import * as dates from '../utils/business-date.ts';

const state = hooks();
const form = await loadModule('app/(dashboard)/orders/new/order-lines-form.tsx', {
    react: state.react, '@/utils/product-price': prices, '@/utils/business-date': dates,
});
const product = { id: 'sample', product_name: 'sample', standard_price: 5, tax_rate: 10, unit: '個' };
const line = { product_id: product.id, product_name: product.product_name, quantity: 1,
    unit_price: 5, amount: 5, tax_rate: 10, tax_amount: 0, unit: '個' };
function render() {
    state.reset();
    return form.default({ products: [product], initialLines: [line, line] });
}
function submitted() {
    return JSON.parse(nodes(render(), n => n.props.name === 'lines')[0].props.value);
}
function selectFirst(value) {
    nodes(render(), n => n.props['aria-label'] === '明細1の商品')[0].props.onChange({ target: { value } });
}
assert.deepEqual(submitted().map(l => l.tax_amount), [0, 1]);
selectFirst('');
const [cleared, remaining] = submitted();
assert.equal(cleared.product_id, '');
assert.equal(cleared.product_name, '');
assert.equal(cleared.unit_price, 0);
assert.equal(cleared.amount, 0);
assert.equal(remaining.tax_amount, 0);
selectFirst(product.id);
assert.deepEqual(submitted().map(l => l.tax_amount), [0, 1]);
