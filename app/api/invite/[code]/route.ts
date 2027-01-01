import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/utils/supabase/server';

export async function GET(request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
    const headers = { 'Cache-Control': 'no-store' };
    const { code } = await params;
    const kind = request.nextUrl.searchParams.get('kind') || 'customer';
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(code) || !['staff','customer'].includes(kind)) {
        return NextResponse.json({ error: '無効な招待コードです。' }, { status: 400, headers });
    }
    try {
        const supabase = await createClient();
        const { data, error } = await supabase.rpc('lookup_company_invitation', { p_code: code, p_kind: kind });
        if (error) return NextResponse.json({ error: '招待情報を確認できません。' }, { status: 503, headers });
        if (!data?.length) return NextResponse.json({ error: '有効な招待情報が見つかりません。' }, { status: 404, headers });
        const { id, name, company_type } = data[0];
        return NextResponse.json({ id, name, company_type }, { headers });
    } catch {
        return NextResponse.json({ error: '招待情報を確認できません。' }, { status: 503, headers });
    }
}
