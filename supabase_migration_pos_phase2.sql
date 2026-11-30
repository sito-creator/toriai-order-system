BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS public.tenant_contracts (
 company_id uuid PRIMARY KEY REFERENCES public.companies(id),
 starts_on date NOT NULL,
 ends_on date,
 suspend_on date,
 readonly_after_end boolean NOT NULL DEFAULT false,
 retain_until date,
 CHECK (ends_on IS NULL OR ends_on >= starts_on),
 CHECK (retain_until IS NULL OR (ends_on IS NOT NULL AND retain_until >= ends_on))
);
ALTER TABLE public.tenant_contracts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tenant_contracts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.tenant_contracts TO service_role;

CREATE OR REPLACE FUNCTION public.tenant_access_for(p_company uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT CASE
   WHEN (now() AT TIME ZONE 'Asia/Tokyo')::date < starts_on THEN 'suspended'
   WHEN suspend_on <= (now() AT TIME ZONE 'Asia/Tokyo')::date THEN 'suspended'
   WHEN ends_on < (now() AT TIME ZONE 'Asia/Tokyo')::date
     THEN CASE WHEN readonly_after_end THEN 'readonly' ELSE 'suspended' END
   ELSE 'active' END
 FROM public.tenant_contracts WHERE company_id = p_company
$$;
REVOKE ALL ON FUNCTION public.tenant_access_for(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.tenant_access_for(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.my_tenant_access()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(public.tenant_access_for(public.get_my_company_id()),'active')
$$;
REVOKE ALL ON FUNCTION public.my_tenant_access() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_tenant_access() TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_phase2_guard_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NOT NULL AND coalesce(auth.role(),'') <> 'service_role'
 AND public.my_tenant_access() <> 'active' THEN
   RAISE EXCEPTION '契約状態により変更できません' USING ERRCODE='42501';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.pos_phase2_guard_write() FROM PUBLIC, anon, authenticated;

-- Restrictive policies supplement existing tenancy and role policies.
DO $$
DECLARE target text; command text; predicate text;
BEGIN
 FOREACH target IN ARRAY ARRAY['products','product_categories','pos_display_settings','pos_sales','orders','order_lines',
   'purchases','purchase_lines','purchase_order_lines','invoices','invoice_lines','invoice_payment_links','quotes','quote_lines',
   'payments','journal_entries','customers','suppliers','supplier_products','company_settings','company_payment_integrations',
   'document_number_sequences','master_terms'] LOOP
   IF EXISTS (SELECT 1 FROM pg_class JOIN pg_namespace n ON n.oid=relnamespace
     WHERE n.nspname='public' AND relname=target AND relrowsecurity) THEN
     EXECUTE format('DROP TRIGGER IF EXISTS pos_phase2_guard_write ON public.%I',target);
     EXECUTE format('CREATE TRIGGER pos_phase2_guard_write BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pos_phase2_guard_write()',target);
     FOREACH command IN ARRAY ARRAY['select','insert','update','delete'] LOOP
       EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'pos_phase2_'||command, target);
       predicate := CASE WHEN command='select' THEN '(select public.my_tenant_access()) <> ''suspended'''
                         ELSE '(select public.my_tenant_access()) = ''active''' END;
       EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO authenticated %s',
         'pos_phase2_'||command, target, command,
         CASE command WHEN 'insert' THEN 'WITH CHECK ('||predicate||')'
           WHEN 'update' THEN 'USING ('||predicate||') WITH CHECK ('||predicate||')'
           ELSE 'USING ('||predicate||')' END);
     END LOOP;
   END IF;
 END LOOP;
END $$;

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS reorder_point integer CHECK (reorder_point BETWEEN 0 AND 999999);
CREATE OR REPLACE FUNCTION public.pos_reorder_candidates(p_offset integer DEFAULT 0, p_limit integer DEFAULT 30)
RETURNS SETOF public.products LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
 SELECT p.* FROM public.products p
 WHERE p.company_id=public.get_my_company_id() AND p.is_active AND p.track_inventory
   AND coalesce(p.stock,0)<p.reorder_point
 ORDER BY p.product_name,p.id OFFSET greatest(p_offset,0) LIMIT least(greatest(p_limit,1),100)
$$;
REVOKE ALL ON FUNCTION public.pos_reorder_candidates(integer,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_reorder_candidates(integer,integer) TO authenticated;
CREATE TABLE IF NOT EXISTS public.pos_tax_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
 rate integer NOT NULL CHECK (rate BETWEEN 0 AND 100),
 starts_on date NOT NULL,
 ends_on date,
 UNIQUE (id, company_id),
 CHECK (ends_on IS NULL OR ends_on >= starts_on)
);
ALTER TABLE public.pos_tax_rules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pos_tax_rules_read ON public.pos_tax_rules;
CREATE POLICY pos_tax_rules_read ON public.pos_tax_rules FOR SELECT TO authenticated
 USING (company_id = public.get_my_company_id() AND (select public.my_tenant_access()) <> 'suspended');
DROP POLICY IF EXISTS pos_tax_rules_insert ON public.pos_tax_rules;
CREATE POLICY pos_tax_rules_insert ON public.pos_tax_rules FOR INSERT TO authenticated
 WITH CHECK (company_id=public.get_my_company_id() AND (select public.my_tenant_access())='active'
   AND EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND company_id=pos_tax_rules.company_id AND role IN ('owner','admin')));
REVOKE ALL ON public.pos_tax_rules FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.pos_tax_rules TO authenticated;
GRANT SELECT ON public.pos_tax_rules TO service_role;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS pos_tax_rule_id uuid;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='products_pos_tax_rule_fk' AND conrelid='public.products'::regclass) THEN
 ALTER TABLE public.products ADD CONSTRAINT products_pos_tax_rule_fk
 FOREIGN KEY (pos_tax_rule_id,company_id) REFERENCES public.pos_tax_rules(id,company_id);
 END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pos_guard_tax_assignment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.uid() IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM public.profiles WHERE id=auth.uid() AND company_id=NEW.company_id AND role IN ('owner','admin')
 ) THEN RAISE EXCEPTION 'POS税率の変更には管理者権限が必要です' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.pos_guard_tax_assignment() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS pos_guard_tax_assignment ON public.products;
CREATE TRIGGER pos_guard_tax_assignment BEFORE UPDATE OF pos_tax_rule_id ON public.products
 FOR EACH ROW WHEN (OLD.pos_tax_rule_id IS DISTINCT FROM NEW.pos_tax_rule_id)
 EXECUTE FUNCTION public.pos_guard_tax_assignment();
DROP TRIGGER IF EXISTS pos_guard_tax_assignment_insert ON public.products;
CREATE TRIGGER pos_guard_tax_assignment_insert BEFORE INSERT ON public.products
 FOR EACH ROW WHEN (NEW.pos_tax_rule_id IS NOT NULL) EXECUTE FUNCTION public.pos_guard_tax_assignment();

CREATE TABLE IF NOT EXISTS public.pos_inventory_movements (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 company_id uuid NOT NULL REFERENCES public.companies(id),
 product_id uuid NOT NULL,
 product_name text NOT NULL,
 product_code text,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 kind text NOT NULL,
 quantity integer NOT NULL,
 before_stock integer NOT NULL,
 after_stock integer NOT NULL,
 related_id uuid,
 operator_id uuid,
 note text,
 CHECK (after_stock - before_stock = quantity)
);
CREATE INDEX IF NOT EXISTS pos_inventory_movements_recent ON public.pos_inventory_movements(company_id, occurred_at DESC, id DESC);
ALTER TABLE public.pos_inventory_movements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS pos_inventory_movements_read ON public.pos_inventory_movements;
CREATE POLICY pos_inventory_movements_read ON public.pos_inventory_movements FOR SELECT TO authenticated
 USING (company_id=public.get_my_company_id() AND (select public.my_tenant_access()) <> 'suspended');
REVOKE ALL ON public.pos_inventory_movements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pos_inventory_movements TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.pos_log_stock_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE previous integer := 0; context jsonb := coalesce(nullif(current_setting('toriai.stock_context', true),''),'{}')::jsonb;
BEGIN
 IF TG_OP='UPDATE' THEN previous := coalesce(OLD.stock,0); END IF;
 IF previous = coalesce(NEW.stock,0) THEN RETURN NEW; END IF;
 INSERT INTO public.pos_inventory_movements(company_id,product_id,product_name,product_code,kind,
   quantity,before_stock,after_stock,related_id,operator_id,note)
 VALUES (NEW.company_id,NEW.id,NEW.product_name,NEW.product_code,
   coalesce(context->>'kind', CASE WHEN TG_OP='INSERT' THEN 'opening' ELSE 'adjustment' END),
   coalesce(NEW.stock,0)-previous,previous,coalesce(NEW.stock,0),
   (context->>'related_id')::uuid,coalesce((context->>'operator_id')::uuid,auth.uid()),context->>'note');
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.pos_log_stock_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS pos_inventory_audit ON public.products;
CREATE TRIGGER pos_inventory_audit AFTER INSERT OR UPDATE OF stock ON public.products
 FOR EACH ROW EXECUTE FUNCTION public.pos_log_stock_change();

CREATE OR REPLACE FUNCTION public.pos_adjust_stock(p_product uuid, p_previous integer, p_stock integer, p_track boolean,
 p_reorder integer, p_kind text, p_note text, p_purchase uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE company uuid := public.get_my_company_id(); product public.products;
BEGIN
 IF company IS NULL OR public.my_tenant_access() <> 'active' OR NOT EXISTS
  (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND company_id=company AND role IN ('owner','admin'))
 THEN RAISE EXCEPTION '在庫を変更する権限がありません' USING ERRCODE='42501'; END IF;
 IF p_stock IS NULL OR p_stock NOT BETWEEN 0 AND 999999 OR p_reorder NOT BETWEEN -1 AND 999999 OR p_track IS NULL
   OR p_kind IS NULL OR p_kind NOT IN ('adjustment','count','receipt','return') OR nullif(btrim(p_note),'') IS NULL OR length(p_note)>500
 THEN RAISE EXCEPTION '在庫数・変動区分・備考を確認してください'; END IF;
 IF p_purchase IS NOT NULL AND (p_kind <> 'receipt' OR NOT EXISTS
   (SELECT 1 FROM public.purchases WHERE id=p_purchase AND company_id=company))
 THEN RAISE EXCEPTION '発注を確認してください'; END IF;
 SELECT * INTO product FROM public.products WHERE id=p_product AND company_id=company FOR UPDATE;
 IF NOT FOUND OR product.stock IS DISTINCT FROM p_previous THEN RAISE EXCEPTION '在庫が更新されました。再読み込みしてください'; END IF;
 IF p_kind IN ('receipt','return') AND p_stock <= coalesce(product.stock,0) THEN RAISE EXCEPTION '増加後の在庫数を入力してください'; END IF;
 PERFORM set_config('toriai.stock_context', jsonb_build_object('kind',p_kind,'related_id',p_purchase,'operator_id',auth.uid(),'note',btrim(p_note))::text,true);
 UPDATE public.products SET stock=p_stock,track_inventory=p_track,reorder_point=CASE WHEN p_reorder=-1 THEN product.reorder_point ELSE p_reorder END WHERE id=product.id;
 PERFORM set_config('toriai.stock_context','',true);
 RETURN jsonb_build_object('id',product.id);
END $$;
REVOKE ALL ON FUNCTION public.pos_adjust_stock(uuid,integer,integer,boolean,integer,text,text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pos_adjust_stock(uuid,integer,integer,boolean,integer,text,text,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.pos_create_sale(p_sale jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.pos_sales; p public.products; l jsonb; reserved jsonb := '[]'; q integer; effective_rate integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(p_sale->>'id', 0));
 SELECT * INTO s FROM public.pos_sales WHERE id = (p_sale->>'id')::uuid;
 IF FOUND THEN
   IF s.company_id <> (p_sale->>'company_id')::uuid THEN RAISE EXCEPTION '会計IDが重複しています'; END IF;
   RETURN to_jsonb(s);
 END IF;
 IF coalesce(public.tenant_access_for((p_sale->>'company_id')::uuid),'active') <> 'active' THEN
   RAISE EXCEPTION '契約状態により新規会計を受け付けられません';
 END IF;
 PERFORM set_config('toriai.stock_context',jsonb_build_object(
   'kind', CASE WHEN p_sale->>'status'='pending' THEN 'reservation' ELSE 'sale' END,
   'related_id',p_sale->>'id','operator_id',p_sale->>'created_by')::text,true);
 FOR l IN SELECT value FROM jsonb_array_elements(p_sale->'lines') ORDER BY value->>'product_id' LOOP
   q := (l->>'quantity')::integer;
   IF q < 1 OR q > 999 THEN RAISE EXCEPTION '数量が不正です'; END IF;
   SELECT * INTO p FROM public.products WHERE id = (l->>'product_id')::uuid AND company_id = (p_sale->>'company_id')::uuid FOR UPDATE;
   IF NOT FOUND OR p.is_active = false THEN RAISE EXCEPTION '販売できない商品です'; END IF;
   SELECT rate INTO effective_rate FROM public.pos_tax_rules
   WHERE id=p.pos_tax_rule_id AND company_id=p.company_id AND starts_on <= (now() AT TIME ZONE 'Asia/Tokyo')::date
     AND (ends_on IS NULL OR ends_on >= (now() AT TIME ZONE 'Asia/Tokyo')::date);
   IF COALESCE(p.standard_price,p.price,0) <> (l->>'price')::numeric OR coalesce(effective_rate,p.tax_rate) <> (l->>'tax_rate')::integer THEN RAISE EXCEPTION '商品価格・税率が更新されました。再読み込みしてください'; END IF;
   IF p.track_inventory THEN
     IF COALESCE(p.stock,0) < q THEN RAISE EXCEPTION '在庫不足: %', p.product_name; END IF;
     UPDATE public.products SET stock = stock - q WHERE id = p.id;
     reserved := reserved || jsonb_build_array(jsonb_build_object('product_id',p.id,'quantity',q));
   END IF;
 END LOOP;
 PERFORM set_config('toriai.stock_context','',true);
 INSERT INTO public.pos_sales(id,company_id,created_by,lines,issuer,subtotal,tax,total,received,change,payment_method,status,stripe_account_id,inventory_reserved,inventory_lines,paid_at)
 VALUES((p_sale->>'id')::uuid,(p_sale->>'company_id')::uuid,(p_sale->>'created_by')::uuid,p_sale->'lines',p_sale->'issuer',(p_sale->>'subtotal')::integer,(p_sale->>'tax')::integer,(p_sale->>'total')::integer,(p_sale->>'received')::integer,(p_sale->>'change')::integer,p_sale->>'payment_method',p_sale->>'status',p_sale->>'stripe_account_id',true,reserved,CASE WHEN p_sale->>'status'='paid' THEN now() ELSE NULL END) RETURNING * INTO s;
 RETURN to_jsonb(s);
END $$;

CREATE OR REPLACE FUNCTION public.pos_transition(p_id uuid, p_company uuid, p_target text, p_reason text DEFAULT NULL, p_user uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.pos_sales; l jsonb;
BEGIN
 SELECT * INTO s FROM public.pos_sales WHERE id=p_id AND company_id=p_company FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION '会計がありません'; END IF;
 IF s.status=p_target THEN RETURN to_jsonb(s); END IF;
 IF p_target='paid' THEN
   IF s.status<>'pending' THEN RAISE EXCEPTION '会計状態が変更されています'; END IF;
   UPDATE public.pos_sales SET status='paid',paid_at=now() WHERE id=s.id RETURNING * INTO s;
 ELSIF p_target='voided' THEN
   IF s.status='paid' AND s.payment_method='card' THEN RAISE EXCEPTION 'カード決済後の返金はStripeで行ってください'; END IF;
   PERFORM set_config('toriai.stock_context',jsonb_build_object(
     'kind', CASE WHEN s.status='pending' THEN 'release' ELSE 'void' END,
     'related_id',s.id,'operator_id',p_user,'note',p_reason)::text,true);
   IF s.inventory_reserved THEN
     FOR l IN SELECT value FROM jsonb_array_elements(s.inventory_lines) ORDER BY value->>'product_id' LOOP
       UPDATE public.products SET stock=COALESCE(stock,0)+(l->>'quantity')::integer WHERE id=(l->>'product_id')::uuid AND company_id=s.company_id;
     END LOOP;
   END IF;
   PERFORM set_config('toriai.stock_context','',true);
   UPDATE public.pos_sales SET status='voided',inventory_reserved=false,void_reason=p_reason,voided_by=p_user,voided_at=now() WHERE id=s.id RETURNING * INTO s;
 ELSE RAISE EXCEPTION '不正な状態遷移'; END IF;
 RETURN to_jsonb(s);
END $$;
REVOKE ALL ON FUNCTION public.pos_create_sale(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pos_transition(uuid,uuid,text,text,uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_create_sale(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.pos_transition(uuid,uuid,text,text,uuid) TO service_role;

COMMIT;
