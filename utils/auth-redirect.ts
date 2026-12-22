// Resolve before redirecting: backslashes can change a URL's origin.
export function authRedirectTarget(origin: string, requested: string | null): URL {
    const fallback = new URL('/dashboard', origin);
    if (!requested?.startsWith('/') || requested.startsWith('//') || /[\\\u0000-\u0020]/.test(requested)) return fallback;
    try {
        const target = new URL(requested, origin);
        return target.origin === fallback.origin ? target : fallback;
    } catch { return fallback; }
}
