'use server'

import { createClient } from '@/utils/supabase/server';
import { getCurrentCompanyId } from '@/utils/auth';
import { parsedOrder, validOrderDate } from '@/utils/ai-order-review';
import { documentNumber } from '@/utils/document-number';
import { revalidatePath } from 'next/cache';

export async function parseOrderDocument(formData: FormData) {
    await getCurrentCompanyId();
    const fileBase64 = formData.get('fileBase64') as string | null;
    const fileMimeType = formData.get('fileMimeType') as string | null;
    const text = formData.get('text') as string | null;

    if (!text?.trim() && !(fileBase64 && fileMimeType)) throw new Error('本文または発注書を指定してください。');
    if (!process.env.GEMINI_API_KEY) {
        throw new Error('GEMINI_API_KEYが設定されていません。.env.localを確認してNext.jsを再起動してください。');
    }

    const parts: any[] = [];

    if (text) {
        parts.push({ text });
    }

    if (fileBase64 && fileMimeType) {
        parts.push({
            inlineData: {
                mimeType: fileMimeType,
                data: fileBase64
            }
        });
    }

    // 最先端のGemini 2.5 Flashに対して、ERP向けの厳格なJSON抽出を指示するシステムプロンプト
    parts.push({
        text: `
あなたは優秀なERPデータ入力アシスタントです。
提供されたテキスト内容、または画像・PDF（FAXや発注依頼の書類）を正確に解析し、以下の構造のJSONデータを厳格に出力してください。
Markdownブロック（\`\`\`json など）や説明文は一切含めず、純粋なJSON文字列の中身だけを返すようにしてください。

【抽出項目（必須）】
- customer_name: 顧客の会社名（正式名称が望ましい。不明な場合は null）
- order_date: 発注日 (YYYY-MM-DD形式、不明な場合は null)
- delivery_date: 納品希望日や対応完了希望日 (YYYY-MM-DD形式、不明な場合は null)
- total_amount: 合計請求額・見積金額 (数値のみ。もし全体合計の記載がない場合は、各アイテムの小計を足し算して計算する)
- items: 注文された商品明細の配列
  - name: 商品名・品目名・サービス名
  - quantity: 数量 (数値)
  - unit_price: 単価 (数値、記載がない場合は 0 を推測または設定)
  - amount: 小計金額 (数値)
- confidence: あなたの読取精度・正確さの自信度合をスコア化（0〜100の数値。手書きや画像が不鮮明で字が潰れている箇所があれば低くする）
`
    });

    const body = {
        contents: [{ parts }],
        generationConfig: {
            temperature: 0.1, // 一字一句正確に読み取るために創造性を極限まで抑える
            responseMimeType: "application/json",
        }
    };

    // 外部モジュール（npm install等）を必要としない、Next.js Server Actions独自の直接Fetch方式
    // ユーザーの「もっとサクサク動くようにしたい」という要望に合わせて、超高速なモデル(gemini-1.5-flash-8b)に変更して速度を改善
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash-8b:generateContent?key=${process.env.GEMINI_API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });

    if (!response.ok) {
        console.error('AI request failed', {status: response.status});
        throw new Error('AIの解析中に通信エラーが発生しました。GeminiのAPIキー等が正しいか確認してください。');
    }

    const json = await response.json();
    if (!json.candidates || json.candidates.length === 0) {
        throw new Error('AIが回答を生成できませんでした。');
    }

    const resultText = json.candidates[0].content.parts[0].text;

    try {
        return parsedOrder(JSON.parse(resultText));
    } catch (e) {
        console.error('AI response format validation failed');
        throw new Error("AIが不正な形式で回答しました。再度お試しください。");
    }
}

export async function registerParsedOrderToDB(form: FormData): Promise<{id?:string;error?:string}> {
    try {
        await getCurrentCompanyId();
        if (!(form instanceof FormData) || form.get('review_confirmed') !== 'on') return {error:'顧客・明細・税率・合計を確認してください。'};
        const customerId = String(form.get('customer_id') || '');
        const date = String(form.get('order_date') || '');
        const delivery = String(form.get('delivery_date') || '');
        if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(customerId) || !validOrderDate(date) || (delivery && !validOrderDate(delivery))) return {error:'登録先の顧客と日付を確認してください。'};
        const lines = JSON.parse(String(form.get('lines') || '[]'));
        if (!Array.isArray(lines) || !lines.length || lines.length > 200 || lines.some(line => !line || !String(line.product_name||'').trim() || !Number.isFinite(Number(line.quantity)) || Number(line.quantity)<=0 || !Number.isFinite(Number(line.unit_price)) || Number(line.unit_price)<0 || ![0,8,10].includes(Number(line.tax_rate)))) return {error:'明細の数量・単価・税率を確認してください。'};
        const db = await createClient();
        const {data,error} = await db.rpc('save_ai_order_with_lines',{
            p_header:{order_number:documentNumber('ORD'),customer_id:customerId,order_date:date,delivery_date:delivery||null,ai_confidence:form.get('ai_confidence')||null},
            p_lines:lines,
        });
        if (error || !data) return {error:'受注を保存できませんでした。入力内容は保持されています。顧客・商品・接続状態を確認してください。'};
        for (const path of ['/orders','/dashboard',`/orders/${data}`]) revalidatePath(path);
        return {id:data};
    } catch { return {error:'受注を保存できませんでした。ログイン状態と入力内容を確認してください。'}; }
}
