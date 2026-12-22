'use server';

import { createClient } from '@/utils/supabase/server';
import { revalidatePath } from 'next/cache';
import { getCurrentCompanyId } from '@/utils/auth';

// One browser request instead of seven queued Server Action round-trips.
// The company comes from the authenticated profile, never a caller argument.
export async function getSettingsPageData() {
    const info = await getCurrentCompanyInfo();
    if (info.error) throw new Error(info.error);
    if (!info.myProfileId) throw new Error('認証されていません');
    const company = Array.isArray(info.company) ? info.company[0] : info.company;
    if (!company?.id) throw new Error('会社情報を確認できません。');
    const [members, invitations, settings, taxRates, bankAccounts, codes] = await Promise.all([
        getCompanyMembers(company.id), ['owner','admin'].includes(info.myRole) ? getCompanyInvitations(company.id) : Promise.resolve([]),
        getCompanySettings(company.id), getTaxRates(company.id), getBankAccounts(company.id),
        getCompanyInviteCode(company.id).catch(() => null),
    ]);
    return { company, myRole: info.myRole, myProfileId: info.myProfileId,
        members, invitations, settings, taxRates, bankAccounts, codes };
}

// 現在のログインユーザーの所属会社情報を取得
export async function getCurrentCompanyInfo() {
    const supabase = await createClient();
    
    // 1. ログインユーザー情報を取得
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
        throw new Error('認証されていません');
    }

    // 2. 所属している会社を取得
    const { data: profile, error: profileError } = await supabase
        .from('profiles')
        .select('company_id, role, companies (id,name,representative_name,address,registration_number,company_type,franchise_id,franchise_role,parent_company_id,is_active)')
        .eq('id', user.id)
        .single();

    if (profileError || !profile) {
        return { 
            error: 'プロフィールを確認できません。再ログインしてください。'
        };
    }

    return {
        company: profile.companies,
        myRole: profile.role,
        myProfileId: user.id,
        error: null
    };
}

// 同じ会社に所属する全メンバーを取得
export async function getCompanyMembers(companyId: string) {
    const supabase = await createClient();
    
    const { data: members, error } = await supabase
        .from('profiles')
        .select('id, display_name, email, role, created_at')
        .eq('company_id', companyId)
        .neq('role', 'customer')
        .order('created_at', { ascending: true });

    if (error) {
        throw new Error('メンバーの取得に失敗しました');
    }

    return members;
}

// 会社情報の更新（会社名のみ）
export async function updateCompanyInfo(companyId: string, name: string) {
    const supabase = await createClient();
    
    const { error } = await supabase
        .from('companies')
        .update({ name })
        .eq('id', companyId);

    if (error) {
        throw new Error('会社情報の更新に失敗しました: ' + error.message);
    }
    
    revalidatePath('/settings');
}

// メンバーの権限更新
export async function updateMemberRole(profileId: string, role: string) {
    const supabase = await createClient();
    
    // role validation
    if (!['admin', 'member'].includes(role)) {
        throw new Error('不正な権限です');
    }

    const { error } = await supabase.rpc('security_update_member_role', { p_profile: profileId, p_role: role });

    if (error) {
        throw new Error('権限の更新に失敗しました');
    }
    
    revalidatePath('/settings');
}

// メンバーを削除（profilesから削除）
// ※RLSをバイパスするためservice role keyを使用
export async function removeMember(profileId: string) {
    const supabase = await createClient();
    
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('認証されていません');
    
    // 自分自身は削除できない
    if (profileId === user.id) {
        throw new Error('自分自身を削除することはできません');
    }
    
    // 自分が同じ会社のowner/adminかチェック
    const { data: myProfile } = await supabase
        .from('profiles')
        .select('role, company_id')
        .eq('id', user.id)
        .single();
    
    if (!myProfile) throw new Error('権限がありません');
    if (myProfile.role !== 'owner' && myProfile.role !== 'admin') {
        throw new Error('管理権限が必要です');
    }

    const { data: access, error: accessError } = await supabase.rpc('my_tenant_access');
    if (accessError || access !== 'active') throw new Error('契約状態により変更できません。');

    // Service Role Key を使用してRLSをバイパス
    const { createAdminClient } = await import('@/utils/supabase/admin');
    const adminSupabase = createAdminClient();
    
    // 対象のプロフィールを取得
    const { data: target } = await adminSupabase
        .from('profiles')
        .select('role, company_id')
        .eq('id', profileId)
        .single();
    
    if (!target) throw new Error('対象のメンバーが見つかりません');
    
    // ownerは削除できない
    if (target.role === 'owner') {
        throw new Error('オーナーを削除することはできません');
    }
    
    if (myProfile.company_id !== target.company_id) {
        throw new Error('権限がありません');
    }
    
    const { error } = await adminSupabase
        .from('profiles')
        .delete()
        .eq('id', profileId);
    
    if (error) throw new Error('メンバーの削除に失敗しました: ' + error.message);
    
    revalidatePath('/settings');
}

// 会社への招待一覧を取得
export async function getCompanyInvitations(companyId: string) {
    const supabase = await createClient();
    
    const { data: invitations, error } = await supabase
        .from('company_invitations')
        .select('id, email, role, created_at')
        .eq('company_id', companyId)
        .order('created_at', { ascending: true });

    if (error) {
        // テーブルが存在しない（マイグレーション前）などの場合は空配列を返すなど安全の対応
        console.error('Failed to load invitations:', error);
        return [];
    }

    return invitations || [];
}

// メンバーの招待を発行
export async function inviteUserToCompany(companyId: string, email: string, role: string) {
    const { supabase, user } = await requireCompanyManager(companyId);

    // Email validation
    if (!email || !email.includes('@')) {
        throw new Error('有効なメールアドレスを入力してください');
    }

    // Role validation
    if (!['admin', 'member'].includes(role)) {
        throw new Error('不正な権限です');
    }

    const { error } = await supabase
        .from('company_invitations')
        .insert({
            company_id: companyId,
            email: email.trim(),
            role,
            created_by: user.id
        });

    if (error) {
        if (error.code === '23505') { // Unique constraint violation
            throw new Error('このメールアドレスは既に招待済みです');
        }
        throw new Error('招待の送信に失敗しました: ' + error.message);
    }
    
    revalidatePath('/settings');
}

// 招待のキャンセル
export async function cancelInvitation(invitationId: string) {
    const { supabase, companyId } = await requireCompanyManager();
    
    const { error } = await supabase
        .from('company_invitations')
        .delete()
        .eq('id', invitationId)
        .eq('company_id', companyId)
        .select('id').single();

    if (error) {
        throw new Error('招待の取り消しに失敗しました');
    }
    
    revalidatePath('/settings');
}

// 会社設定の取得（デザイン等）
export async function getCompanySettings(companyId: string) {
    const supabase = await createClient();
    const { data: settings, error } = await supabase
        .from('company_settings')
        .select('*')
        .eq('company_id', companyId)
        .single();
    
    // まだレコードがない場合はデフォルト値を使うために null エラーは無視
    if (error && error.code !== 'PGRST116') {
        console.error('Failed to load company settings:', error);
    }
    return settings || { theme_color: '#4f46e5', layout_type: 'modern' };
}

// 会社設定の更新
export async function updateCompanySettings(companyId: string, payload: Record<string, unknown>) {
    const supabase = await createClient();
    
    // upsert (なければ作成、あれば更新)
    const { error } = await supabase
        .from('company_settings')
        .upsert({ 
            ...payload,
            company_id: companyId
        });

    if (error) throw new Error('会社設定の更新に失敗しました: ' + error.message);
    revalidatePath('/settings');
}

// 税率マスタ一覧取得
export async function getTaxRates(companyId: string) {
    const supabase = await createClient();
    const { data, error } = await supabase
        .from('tax_rates')
        .select('*')
        .eq('company_id', companyId)
        .order('rate', { ascending: false });

    if (error) console.error('Failed to load tax rates:', error);
    return data || [];
}

export async function saveTaxRate(companyId: string, taxRate: Record<string, unknown>) {
    await saveDefaultSetting('tax', companyId, taxRate);
}

async function saveDefaultSetting(kind: 'tax'|'bank', requestedCompany: string, values: Record<string, unknown>) {
    const companyId=await getCurrentCompanyId();
    if (requestedCompany !== companyId) throw new Error('所属会社を確認できません。再読み込みしてください。');
    const keys=kind==='tax'?['id','name','rate','is_default']:['id','bank_name','branch_name','account_type','account_number','account_name','is_default'];
    if (!values || typeof values !== 'object') throw new Error('設定内容を確認してください。');
    const payload=Object.fromEntries(keys.filter(key=>values[key]!==undefined).map(key=>[key,values[key]]));
    const supabase = await createClient();
    const { data, error }=await supabase.rpc('save_default_setting',{p_kind:kind,p_values:payload});
    if (error || !data) throw new Error('設定の保存結果を確認できませんでした。再保存する前に設定を再読み込みし、入力内容と権限を確認してください。');
    revalidatePath('/settings');
}

export async function deleteTaxRate(id: string) {
    const supabase = await createClient();
    await supabase.from('tax_rates').delete().eq('id', id);
}

// 振込先口座マスタ一覧取得
export async function getBankAccounts(companyId: string) {
    const supabase = await createClient();
    const { data, error } = await supabase
        .from('bank_accounts')
        .select('*')
        .eq('company_id', companyId)
        .order('created_at', { ascending: true });

    if (error) console.error('Failed to load bank accounts:', error);
    return data || [];
}

export async function saveBankAccount(companyId: string, account: Record<string, unknown>) {
    await saveDefaultSetting('bank',companyId,account);
}

export async function deleteBankAccount(id: string) {
    const supabase = await createClient();
    await supabase.from('bank_accounts').delete().eq('id', id);
}

// 会社の招待コードを取得
export async function getCompanyInviteCode(companyId: string) {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('security_get_invite_codes', { p_company: companyId });
    
    if (error) throw new Error('招待コードの取得に失敗しました');
    return {
        inviteCode: data?.inviteCode || null,
        staffInviteCode: data?.staffInviteCode || null,
    };
}

// 招待コードを再生成（スタッフ用とお客様用の両方）
export async function regenerateInviteCode(companyId: string, type: 'staff' | 'customer' = 'staff') {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('security_rotate_invite_code', { p_company: companyId, p_kind: type });
    
    if (error || !data) throw new Error('招待コードを再生成できません。権限と契約状態を確認してください。');
    return data as string;
}

// 招待コードから会社情報を取得（未認証ユーザー向け）
export async function getCompanyByInviteCode(inviteCode: string) {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('lookup_company_invitation', { p_code: inviteCode, p_kind: 'customer' });
    
    if (error || !data?.length) {
        return null;
    }
    return { id: data[0].id, name: data[0].name };
}

// ストレージへの画像アップロード
export async function uploadCompanyAsset(companyId: string, formData: FormData) {
    const { supabase } = await requireCompanyManager(companyId);
    const file = formData.get('file') as File;
    const type = formData.get('type') as string; // 'logo' or 'stamp'
    
    if (!(file instanceof File) || !['logo','stamp'].includes(type)) throw new Error('画像と用途を確認してください。');
    const extensions: Record<string,string> = { 'image/png':'png', 'image/jpeg':'jpg', 'image/webp':'webp' };
    const fileExt = extensions[file.type];
    if (!fileExt || file.size < 1 || file.size > 2*1024*1024) throw new Error('PNG・JPEG・WebP形式の2MB以下の画像を選択してください。');

    // ユニークなファイル名を生成 (キャッシュ対策)
    const fileName = `${companyId}/${type}_${Date.now()}.${fileExt}`;

    const { error } = await supabase.storage
        .from('company_assets')
        .upload(fileName, file, {
            cacheControl: '3600',
            upsert: false
        });

    if (error) {
        throw new Error(error.message);
    }

    // パブリックURLを取得
    const { data: { publicUrl } } = supabase.storage
        .from('company_assets')
        .getPublicUrl(fileName);

    return publicUrl;
}

async function requireCompanyManager(requestedCompany?: string) {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) throw new Error('認証されていません');
    const { data: profile, error } = await supabase.from('profiles')
        .select('company_id,role').eq('id',user.id).single();
    if (error || !profile?.company_id || !['owner','admin'].includes(profile.role)
        || (requestedCompany !== undefined && requestedCompany !== profile.company_id)) {
        throw new Error('所属会社の管理権限が必要です');
    }
    const { data: access, error: accessError } = await supabase.rpc('my_tenant_access');
    if (accessError || access !== 'active') throw new Error('契約状態により変更できません。');
    return { supabase, user, companyId: profile.company_id as string };
}
