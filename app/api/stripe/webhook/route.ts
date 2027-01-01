import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { syncPosPayment } from '@/utils/pos-payment';

function verifyStripeSignature(payload: string, signatureHeader: string, secret: string) {
    const parts = signatureHeader.split(',').map((part) => part.split('='));
    const timestamp = parts.find(([key]) => key === 't')?.[1];
    const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value);
    if (!timestamp || signatures.length === 0) return false;

    const timestampSeconds = Number(timestamp);
    if (!Number.isFinite(timestampSeconds) || Math.abs(Date.now() / 1000 - timestampSeconds) > 300) return false;

    const expected = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
    const expectedBuffer = Buffer.from(expected, 'hex');
    return signatures.some((signature) => {
        const received = Buffer.from(signature, 'hex');
        return received.length === expectedBuffer.length && timingSafeEqual(received, expectedBuffer);
    });
}

export async function POST(request: NextRequest) {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    const signature = request.headers.get('stripe-signature');
    if (!secret || !signature) return NextResponse.json({ error: 'Webhook設定がありません。' }, { status: 400 });

    const payload = await request.text();
    if (!verifyStripeSignature(payload, signature, secret)) {
        return NextResponse.json({ error: '署名を確認できません。' }, { status: 400 });
    }

    const event = JSON.parse(payload) as {
        account?: string;
        type?: string;
        created?: number;
        data?: { object?: { id?: string; mode?: string; payment_status?: string; amount_total?: number; currency?: string; metadata?: { invoice_id?: string; pos_sale_id?: string } } };
    };
    if (!['checkout.session.completed','checkout.session.expired'].includes(event.type || '')) return NextResponse.json({ received: true });

    const session = event.data?.object;
    if (session?.metadata?.pos_sale_id && session.id) {
        const {data:sale,error} = await createAdminClient().from('pos_sales').select('id,company_id').eq('id',session.metadata.pos_sale_id).eq('stripe_session_id',session.id).eq('stripe_account_id',event.account || '').maybeSingle();
        if (error) return NextResponse.json({error:'会計の照合に失敗しました。'},{status:500});
        if (!sale) return NextResponse.json({error:'会計への関連付けを待機中です。'},{status:503});
        try {
            const current = await syncPosPayment(sale.id, sale.company_id);
            if (event.type === 'checkout.session.completed' && current.status === 'paid'
                && session.payment_status === 'paid' && typeof event.created === 'number'
                && Number.isSafeInteger(event.created) && event.created > 0) {
                const { error: timestampError } = await createAdminClient().from('pos_sales')
                    .update({ stripe_completed_at: new Date(event.created * 1000).toISOString() })
                    .eq('id', sale.id).eq('company_id', sale.company_id).eq('stripe_session_id', session.id)
                    .eq('status', 'paid').is('stripe_completed_at', null);
                if (timestampError) throw timestampError;
            }
        } catch {
            return NextResponse.json({ error: '決済状態の反映を再試行してください。' }, { status: 500 });
        }
        return NextResponse.json({received:true});
    }
    if (event.type !== 'checkout.session.completed') return NextResponse.json({received:true});
    const invoiceId = session?.metadata?.invoice_id;
    if (!session?.id || !invoiceId) return NextResponse.json({ received: true });
    if (session.payment_status !== 'paid') return NextResponse.json({ received: true });
    if (session.mode !== 'payment' || !event.account || !Number.isSafeInteger(session.amount_total)
        || (session.amount_total ?? 0) <= 0 || session.currency !== 'jpy'
        || !Number.isSafeInteger(event.created) || (event.created ?? 0) <= 0
        || event.created! > Math.floor(Date.now()/1000)+300) {
        return NextResponse.json({ error: '決済通知の内容を確認できません。' }, { status: 400 });
    }
    try {
        const { data, error } = await createAdminClient().rpc('security_apply_invoice_payment', {
            p_session: session.id, p_account: event.account, p_invoice: invoiceId,
            p_amount: session.amount_total, p_currency: session.currency,
            p_paid_at: new Date(event.created! * 1000).toISOString(),
        });
        if (error || !['applied','already_applied'].includes(data)) {
            const status = error?.code === 'P0002' ? 503 : error?.code === '22023' ? 400 : error?.code === '23505' ? 409 : 500;
            return NextResponse.json({ error: '入金反映を確認できません。再試行または管理者による確認が必要です。' }, { status });
        }
        return NextResponse.json({ received: true });
    } catch {
        return NextResponse.json({ error: '入金反映を再試行してください。' }, { status: 500 });
    }
}
