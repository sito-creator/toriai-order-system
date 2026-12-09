import assert from 'node:assert/strict';
import { test } from 'node:test';
import qr from 'qrcode-generator';
import { loadModule, nodes, text } from './operation-fixture.mjs';

test('POS renders a payment QR locally and replaces it with an expiry notice', async () => {
    let expired = false;
    let expire;
    const { default: CheckoutQr } = await loadModule('app/(dashboard)/pos/checkout-qr.tsx', {
        'qrcode-generator': { default: qr },
        react: {
            useState: () => [expired, value => { expired = value; }],
            useMemo: compute => compute(),
            useEffect: effect => effect(),
        },
    }, {
        setTimeout: callback => { expire = callback; return 1; },
        clearTimeout: () => {},
    });
    const props = {
        url: 'https://checkout.stripe.com/c/pay/cs_test_123',
        expiresAt: '2099-01-01T00:00:00Z',
    };
    const tree = CheckoutQr(props);
    const [picture] = nodes(tree, node => node.type === 'svg');
    assert.equal(picture.props['aria-label'], 'お支払い用QRコード');
    assert.match(nodes(picture, node => node.type === 'path')[0].props.d, /^M\d+ \d+h1v1h-1z/);
    assert.match(text(tree), /有効期限/);
    expire();
    const expiredTree = CheckoutQr(props);
    assert.equal(nodes(expiredTree, node => node.type === 'svg').length, 0);
    assert.match(text(expiredTree), /表示期限が過ぎました/);
});
