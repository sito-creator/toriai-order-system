import { type EmailOtpType } from '@supabase/supabase-js'
import { NextResponse, type NextRequest } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { authRedirectTarget } from '@/utils/auth-redirect'

export async function GET(request: NextRequest) {
    const url = new URL(request.url)
    const tokenHash = url.searchParams.get('token_hash')
    const type = url.searchParams.get('type') as EmailOtpType | null
    const next = authRedirectTarget(url.origin, url.searchParams.get('next'))

    if (tokenHash && type) {
        const supabase = await createClient()
        const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
        if (!error) return NextResponse.redirect(next)
    }

    return NextResponse.redirect(new URL('/login?error=email_confirmation_failed', url.origin))
}
