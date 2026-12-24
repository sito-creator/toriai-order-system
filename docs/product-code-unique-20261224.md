# 商品コード重複の防止

商品CSVを再取り込みすると、登録済みの商品コードでも新しい商品として追加されていた。
会社ごとのDB一意インデックスで、CSV・手動作成・編集・同時登録をまとめて保護する。
CSVの重複は想定内のエラーとして返し、成功件数の通知を表示しない。

## 仕様

- 同じ会社の、空ではない同じ商品コードは重複登録不可。CSVは全行を1つのINSERTで保存し、1行でも衝突すれば全行を登録しない。既存商品の上書きは行わない。
- 先頭・末尾の半角空白はDB照合でも除く。入力フォーム・CSVでの既存のtrim処理は継続。
- 別会社で同じコードは使用可。コード未入力（NULL／空白のみ）は従来どおり複数の商品で使用可。
- 大文字小文字の区別は既存どおり。SKU-1 と sku-1 は別のコード。
- 編集時は自分自身のコードを維持できるが、同じ会社の別商品のコードへの変更は不可。

## SQLの実行順

通常の検証は開発用Supabaseだけで行う。本番SQL・公開は伊藤社長による確認と反映手順に従う。この変更の開発作業では本番へ適用しない。

1. 対象プロジェクトを確認し、既存の重複を確認する。下記SQLは件数だけを返す。重複がある場合、商品参照や利用状況を確認して番号変更等の方針を決める。削除・自動統合は行わない。

   ```sql
   select count(*) as duplicate_groups
   from (
     select company_id,btrim(product_code)
     from public.products
     where company_id is not null and nullif(btrim(product_code),'') is not null
     group by company_id,btrim(product_code) having count(*)>1
   ) d;
   ```

2. 重複を解消後、`supabase_migration_product_code_unique_20261224.sql` を実行。既存重複が残る場合はエラーで止まり、商品を自動変更しない。適用時は短時間のテーブル書込ロックを取るため、実行時間帯を調整する。
3. 以下でインデックスの有効性と定義を確認する。

   ```sql
   select indisunique,indisvalid,pg_get_indexdef(indexrelid)
   from pg_index
   where indexrelid='public.products_company_code_unique'::regclass;
   ```

4. 修正コードを反映し、架空の正常CSVを1件登録→同じCSVを再取込してエラーになること、一覧が1件のままであることを確認する。正常行＋既存コードのCSVが全行拒否されることも確認する。

このマイグレーションに先行必須となる未統合PRのSQLはない。既存のproducts表とcompany_id・product_code列が前提。

## 戻し方

戻す必要がある場合は、重複登録を再び許す影響を確認して `supabase_rollback_product_code_unique_20261224.sql` を実行する。
このSQLはインデックスだけを削除し、商品データは変更・削除しない。重複防止の目的から、アプリだけを戻す場合でも可能ならインデックスを維持する。

## 検証

- `tests/product-code-unique.test.mjs` は実際のPostgreSQL（PGlite）へマイグレーションを適用して確認する。既存重複での停止と非改変、再適用、会社単位の作成／編集制約、空コード、大文字小文字、CSV全行の原子性、競合する取込、UIエラー通知、ロールバックを含む。
- 他社のコードを使えることは架空会社を使った隔離DBで確認する。開発DBに別の実ユーザーや会社を作らない。
- 開発DBの既存検証データの整理・画面写真・実レコードIDは公開リポジトリに含めず、非公開の作業記録に残す。
