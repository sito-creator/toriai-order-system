BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.pos_sales ADD COLUMN IF NOT EXISTS stripe_completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS stripe_checkout_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS pos_sales_company_paid_date
ON public.pos_sales (company_id, (coalesce(stripe_completed_at, paid_at, created_at)))
WHERE status IN ('paid', 'voided');

CREATE INDEX IF NOT EXISTS pos_sales_company_cash_void_date
ON public.pos_sales (company_id, voided_at)
WHERE status = 'voided' AND payment_method = 'cash';

-- Run with the caller's privileges so the POS tenant policy also applies.
CREATE OR REPLACE FUNCTION public.pos_sales_analytics(
  p_start date, p_end date, p_hour integer DEFAULT NULL,
  p_product text DEFAULT NULL, p_category text DEFAULT NULL,
  p_method text DEFAULT NULL, p_product_id text DEFAULT NULL
) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH period AS (
    SELECT p_start::timestamp AT TIME ZONE 'Asia/Tokyo' AS starts_at,
      (p_end + 1)::timestamp AT TIME ZONE 'Asia/Tokyo' AS ends_at
    WHERE p_end - p_start BETWEEN 0 AND 365
  ), sales AS (
    SELECT s.id, s.payment_method,
      (coalesce(s.stripe_completed_at, s.paid_at, s.created_at) AT TIME ZONE 'Asia/Tokyo')::date AS sold_on,
      extract(hour FROM (CASE WHEN s.payment_method = 'cash' THEN s.paid_at
        ELSE s.stripe_completed_at END) AT TIME ZONE 'Asia/Tokyo')::int AS sold_hour,
      1 AS direction, s.lines
    FROM public.pos_sales s CROSS JOIN period
    WHERE s.company_id = public.get_my_company_id()
      AND s.status IN ('paid', 'voided')
      AND (s.status = 'paid' OR s.payment_method = 'cash' OR s.paid_at IS NOT NULL)
      AND coalesce(s.stripe_completed_at, s.paid_at, s.created_at) >= period.starts_at
      AND coalesce(s.stripe_completed_at, s.paid_at, s.created_at) < period.ends_at
    UNION ALL
    SELECT s.id, s.payment_method, (s.voided_at AT TIME ZONE 'Asia/Tokyo')::date,
      extract(hour FROM s.voided_at AT TIME ZONE 'Asia/Tokyo')::int, -1, s.lines
    FROM public.pos_sales s CROSS JOIN period
    WHERE s.company_id = public.get_my_company_id()
      AND s.status = 'voided' AND s.payment_method = 'cash'
      AND s.voided_at >= period.starts_at
      AND s.voided_at < period.ends_at
  ), lines AS (
    SELECT sales.*, line.value AS item, line.ordinality,
      (line.value->>'price')::numeric * (line.value->>'quantity')::numeric AS amount,
      (line.value->>'quantity')::numeric AS units,
      (line.value->>'tax_rate')::numeric AS rate
    FROM sales
    CROSS JOIN LATERAL jsonb_array_elements(sales.lines) WITH ORDINALITY AS line(value, ordinality)
  ), allocated AS (
    SELECT *,
      sum(amount) OVER (PARTITION BY id, direction, rate ORDER BY ordinality) AS running_amount
    FROM lines
  ), filtered AS (
    SELECT *,
      floor(running_amount * rate / 100) - floor((running_amount - amount) * rate / 100) AS line_tax,
      coalesce(item->>'name', '商品名不明') AS product_name,
      CASE WHEN NOT (item ? 'category_name') THEN '記録なし'
        ELSE coalesce(item->>'category_name', '未分類') END AS category_name
    FROM allocated
  ), results AS (
    SELECT grouping.dimension, grouping.key,
      (array_agg(grouping.label ORDER BY sold_on DESC, id DESC, ordinality))[1] AS label,
      sum(amount * direction) AS net, sum(line_tax * direction) AS tax,
      sum((amount + line_tax) * direction) AS gross, sum(units * direction) AS quantity,
      count(DISTINCT id) FILTER (WHERE direction = 1) AS transactions,
      coalesce(sum(amount + line_tax) FILTER (WHERE direction = -1), 0) AS reversals
    FROM filtered
    CROSS JOIN LATERAL (VALUES
      ('summary', NULL, '合計'), ('day', sold_on::text, sold_on::text),
      ('hour', coalesce(lpad(sold_hour::text, 2, '0'), '時刻不明'), coalesce(lpad(sold_hour::text, 2, '0'), '時刻不明')),
      ('product', coalesce(item->>'product_id', product_name),
        product_name || coalesce('（' || nullif(item->>'product_code', '') || '）', '')),
      ('category', category_name, category_name),
      ('method', payment_method, CASE payment_method WHEN 'cash' THEN '現金' ELSE 'カード' END)
    ) AS grouping(dimension, key, label)
    WHERE (p_hour IS NULL OR p_hour = sold_hour)
      AND (p_method IS NULL OR p_method = payment_method)
      AND (p_product IS NULL OR strpos(lower(product_name), lower(p_product)) > 0
        OR strpos(lower(coalesce(item->>'product_code', '')), lower(p_product)) > 0)
      AND (p_product_id IS NULL OR p_product_id = coalesce(item->>'product_id', product_name))
      AND (p_category IS NULL OR p_category = category_name)
    GROUP BY grouping.dimension, grouping.key
  )
  SELECT coalesce(jsonb_agg(to_jsonb(results)), '[]'::jsonb) FROM results;
$$;
REVOKE ALL ON FUNCTION public.pos_sales_analytics(date,date,integer,text,text,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_sales_analytics(date,date,integer,text,text,text,text) TO authenticated;

COMMIT;
