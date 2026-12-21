'use client';

import { useSyncExternalStore, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { addProduct } from '@/app/actions/products';

const subscribeReady = () => () => {};
const clientReady = () => true;
const serverReady = () => false;

export default function ProductForm({children, saveProductAction = addProduct, expectedProduct}: {
    children: ReactNode;
    saveProductAction?: typeof addProduct;
    expectedProduct?: string;
}) {
    const [error, setError] = useState('');
    const [pending, setPending] = useState(false);
    const submitting = useRef(false);
    // RSC refreshes may change server props while uncontrolled inputs stay dirty.
    // Keep the comparison baseline from when this editor was first opened.
    const [initialExpected] = useState(expectedProduct);
    const ready = useSyncExternalStore(subscribeReady, clientReady, serverReady);
    const router = useRouter();

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (!ready || submitting.current) return;
        const form = new FormData(event.currentTarget);
        submitting.current = true;
        setError('');
        setPending(true);
        let saved = false;
        try {
            const result = await saveProductAction(form);
            if (result.error || !result.id) {
                setError(result.error || '商品を保存できませんでした。');
                return;
            }
            saved = true;
            router.push('/products');
            router.refresh();
        } catch {
            setError('通信に失敗しました。再度保存する前に商品一覧をご確認ください。入力内容はこの画面に保持しています。');
        } finally {
            if (!saved) {
                submitting.current = false;
                setPending(false);
            }
        }
    }

    return <form method="post" onSubmit={submit} className="p-6 space-y-6" aria-busy={pending}>
        {initialExpected !== undefined && <input type="hidden" name="expected_product" value={initialExpected} />}
        {error && <p role="alert" className="rounded-lg bg-rose-50 border border-rose-200 p-4 text-rose-700">{error}</p>}
        {pending && <p role="status" className="text-indigo-700 font-semibold">商品を保存しています…</p>}
        {!ready && <p role="status" className="text-slate-500">入力フォームを準備しています…</p>}
        <fieldset disabled={!ready || pending} className="space-y-6 disabled:opacity-60">{children}</fieldset>
    </form>;
}
