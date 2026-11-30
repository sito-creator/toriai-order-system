'use client';

import { useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';

function createMatrix(url: string) {
    try {
        const code = qrcode(0, 'M');
        code.addData(url);
        code.make();
        const modules = code.getModuleCount();
        const margin = 4;
        const cells: string[] = [];
        for (let y = 0; y < modules; y++) {
            for (let x = 0; x < modules; x++) {
                if (code.isDark(y, x)) cells.push(`M${x + margin} ${y + margin}h1v1h-1z`);
            }
        }
        return { size: modules + margin * 2, path: cells.join('') };
    } catch {
        return null;
    }
}

export default function CheckoutQr({ url, expiresAt }: { url: string; expiresAt?: string | null }) {
    const [expired, setExpired] = useState(false);
    const matrix = useMemo(() => createMatrix(url), [url]);

    useEffect(() => {
        if (!expiresAt) return;
        const remaining = Date.parse(expiresAt) - Date.now();
        const timer = setTimeout(() => setExpired(true), Math.max(0, remaining));
        return () => clearTimeout(timer);
    }, [expiresAt]);

    if (expired) return <p role="status" className="my-4 rounded-lg bg-amber-50 p-3 text-amber-900">
        お支払い用QRコードの表示期限が過ぎました。支払状況を確認してください。
    </p>;

    return <div className="my-4 text-center">
        {matrix ? <>
            <p>お客様のスマートフォンでQRコードを読み取って、お支払いをお願いします。</p>
            <svg width="288" height="288" viewBox={`0 0 ${matrix.size} ${matrix.size}`}
                role="img" aria-label="お支払い用QRコード" shapeRendering="crispEdges" className="mx-auto h-auto max-w-full">
                <rect width={matrix.size} height={matrix.size} fill="white" />
                <path d={matrix.path} fill="black" />
            </svg>
        </> : <p role="status">QRコードを表示できません。下の決済URLを使用してください。</p>}
        {expiresAt && <p className="text-sm text-slate-600">
            有効期限 {new Intl.DateTimeFormat('ja-JP', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Tokyo' }).format(new Date(expiresAt))}（日本時間）
        </p>}
    </div>;
}
