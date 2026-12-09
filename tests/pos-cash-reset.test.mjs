import assert from 'node:assert/strict';
import { hooks, loadModule, nodes, text } from './operation-fixture.mjs';
import * as catalog from '../utils/pos-catalog.ts';
import { posTotals } from '../utils/pos.ts';

const state = hooks();
const Picker = () => null;
const product = { id: 'sample', name: 'カット', price: 4500, tax_rate: 10 };
const register = await loadModule('app/(dashboard)/pos/register.tsx', {
    react: state.react, '@/utils/pos': { posTotals }, '@/utils/pos-catalog': catalog,
    './catalog-picker': { default: Picker }, './checkout-qr': { default: () => null },
}, { fetch: async () => { throw Error('Unexpected network request'); } });

function control(predicate) {
    state.reset();
    const tree = register.default({ initialCatalog: { products: [product] } });
    return nodes(tree, predicate)[0].props;
}
const add = () => control(n => n.type === Picker).onAdd(product);
const button = name => control(n => n.type === 'button' && (n.props['aria-label'] === name || text(n) === name));
const cash = () => control(n => n.type === 'input' && n.props.max === '99999999');

for (const action of ['カットを削除', 'カットを減らす']) {
    add();
    add();
    button('¥10,000').onClick();
    button('カットを減らす').onClick();
    assert.equal(cash().value, '10000');
    button(action).onClick();
    assert.equal(cash().value, '');
    assert.equal(cash().disabled, true);
    assert.equal(button('¥5,000').disabled, true);
    add();
    assert.equal(cash().value, '');
    assert.equal(button('現金会計を確定').disabled, true);
    button('¥5,000').onClick();
    assert.equal(button('現金会計を確定').disabled, false);
    button('カットを削除').onClick();
}
