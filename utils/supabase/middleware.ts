import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function updateSession(request: NextRequest) {
    const { pathname } = request.nextUrl;
    let response = NextResponse.next({ request });

    const supabase = createServerClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        {
            cookies: {
                getAll: () => request.cookies.getAll(),
                setAll(cookiesToSet) {
                    cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
                    response = NextResponse.next({ request });
                    cookiesToSet.forEach(({ name, value, options }) =>
                        response.cookies.set(name, value, options)
                    );
                },
            },
        }
    );

    // Cookieの有無ではなく、署名と有効期限を検証する。
    const { data: claimsData } = await supabase.auth.getClaims();
    const isAuthenticated = Boolean(claimsData?.claims);

    // 公開パスはそのまま通す
    const isPublicPath =
        pathname === '/pos/payment-result' ||
        pathname === '/' ||
        pathname.startsWith('/lp') ||
        pathname.startsWith('/forgot-password') ||
        pathname.startsWith('/invite') ||
        pathname.startsWith('/login') ||
        pathname.startsWith('/auth') ||
        pathname.startsWith('/api') ||
        pathname.startsWith('/_next') ||
        pathname.startsWith('/favicon');

    if (!isAuthenticated && !isPublicPath) {
        const url = request.nextUrl.clone();
        url.pathname = '/login';
        url.searchParams.set('next', pathname);
        return NextResponse.redirect(url);
    }

    if (isAuthenticated && pathname.startsWith('/login')) {
        const url = request.nextUrl.clone();
        url.pathname = '/dashboard';
        return NextResponse.redirect(url);
    }

    const protectedApi = pathname.startsWith('/api/') && pathname !== '/api/stripe/webhook'
        && !pathname.startsWith('/api/invite');
    if (isAuthenticated && pathname !== '/contract-status' && (!isPublicPath || protectedApi)) {
        const { data: access, error } = await supabase.rpc('my_tenant_access');
        const method = request.method;
        const read = method === 'GET' || method === 'HEAD';
        const existingPayment = pathname === '/api/pos' && method === 'PUT';
        if (error) {
            return NextResponse.json({ error: '契約状態を確認できませんでした。' }, { status: 503 });
        }
        if (!existingPayment && (access === 'suspended' || (access === 'readonly' && !read))) {
            if (protectedApi || !read) {
                return NextResponse.json({ error: '契約状態により操作できません。' }, { status: 403 });
            }
            const target = request.nextUrl.clone();
            target.pathname = '/contract-status';
            target.search = '';
            return NextResponse.redirect(target);
        }
    }

    return response;
}
