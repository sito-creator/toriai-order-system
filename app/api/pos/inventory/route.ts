import { createClient } from '@/utils/supabase/server';

export async function PATCH(request: Request) {
    const db = await createClient();
    const { data: { user } } = await db.auth.getUser();
    if (!user) return Response.json({error:'ログインが必要です。'},{status:401});
    const {data:profile} = await db.from('profiles').select('company_id,role').eq('id',user.id).single();
    if (!profile?.company_id || !['owner','admin'].includes(profile.role)) return Response.json({error:'会社オーナー・管理者のみ設定できます。'},{status:403});
    const body = await request.json();
    if (typeof body.track_inventory !== 'boolean' || !Number.isSafeInteger(body.stock) || body.stock < 0 || body.stock > 999999) return Response.json({error:'在庫数は0〜999999の整数で入力してください。'},{status:400});
    const { error } = await db.rpc('pos_adjust_stock', {
        p_product: body.id, p_previous: body.previous_stock, p_stock: body.stock,
        p_track: body.track_inventory, p_reorder: -1, p_kind: 'adjustment', p_note: 'POSレジの在庫設定',
    });
    if (error) return Response.json({ error: error.message }, { status: error.code === '42501' ? 403 : 409 });
    return Response.json({ product: { id: body.id, stock: body.stock, track_inventory: body.track_inventory } });
}
