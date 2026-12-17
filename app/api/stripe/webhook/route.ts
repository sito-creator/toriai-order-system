import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/utils/supabase/admin';
import { syncPosPayment } from '@/utils/pos-payment';
import { japanDate } from '@/utils/business-date';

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
        data?: { object?: { id?: string; payment_status?: string; metadata?: { invoice_id?: string; pos_sale_id?: string } } };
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
    if (!Number.isSafeInteger(event.created) || !event.created || event.created < 1 || !Number.isFinite(new Date(event.created * 1000).getTime())) {
        return NextResponse.json({ error: '決済日時を確認できません。' }, { status: 400 });
    }

    const supabase = createAdminClient();
    const paidAt = new Date(event.created * 1000).toISOString();
    const { data: link, error: linkError } = await supabase
        .from('invoice_payment_links')
        .update({ status: 'paid', paid_at: paidAt, updated_at: paidAt })
        .eq('provider_payment_id', session.id)
        .eq('provider_account_id', event.account || '')
        .eq('invoice_id', invoiceId).select('invoice_id, company_id').maybeSingle();
    if (linkError || !link) return NextResponse.json({ error: '請求書との決済関連付けを確認できません。' }, { status: 409 });
    const { error: invoiceError } = await supabase.from('invoices')
        .update({ status: '入金済', payment_date: japanDate(new Date(paidAt)) })
        .eq('id', invoiceId).eq('company_id', link.company_id);
    if (invoiceError) return NextResponse.json({ error: '請求書への決済反映を再試行してください。' }, { status: 500 });

    return NextResponse.json({ received: true });
}
