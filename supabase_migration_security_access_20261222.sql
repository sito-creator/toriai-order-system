-- Apply to development first. No business records or user roles are modified.
-- Requires the existing multi-tenant, invitations and POS phase-2 migrations.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

-- Authenticated users may edit their display name, never their identity/authority.
REVOKE UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;
DO $$ DECLARE cols text; BEGIN
 SELECT string_agg(quote_ident(attname), ',') INTO cols FROM pg_attribute
 WHERE attrelid='public.profiles'::regclass AND attnum>0 AND NOT attisdropped;
 EXECUTE 'REVOKE UPDATE ('||cols||') ON public.profiles FROM PUBLIC, anon, authenticated';
END $$;
GRANT UPDATE (display_name) ON public.profiles TO authenticated;

CREATE OR REPLACE FUNCTION public.security_company_manager(p_company uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=auth.uid()
   AND (p.is_system_admin IS TRUE OR (p.company_id=p_company AND p.role IN ('owner','admin'))))
$$;
REVOKE ALL ON FUNCTION public.security_company_manager(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.security_company_manager(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.security_can_view_company(p_company uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles p
 JOIN public.companies own ON own.id=p.company_id
 JOIN public.companies target ON target.id=p_company
 WHERE p.id=auth.uid() AND (
   target.id=p.company_id OR p.is_system_admin IS TRUE
   OR ((p.is_franchise_admin IS TRUE OR p.role='owner') AND target.parent_company_id=p.company_id)
   OR (p.is_franchise_admin IS TRUE AND own.company_type='tenant'
       AND target.company_type='customer' AND own.franchise_id IS NOT NULL
       AND target.franchise_id=own.franchise_id)))
$$;
REVOKE ALL ON FUNCTION public.security_can_view_company(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.security_can_view_company(uuid) TO authenticated, service_role;

-- A restrictive policy also fences any older permissive SELECT policy.
DROP POLICY IF EXISTS "Anyone can read company by invite_code" ON public.companies;
DROP POLICY IF EXISTS "Anyone can view companies by invite_code" ON public.companies;
DROP POLICY IF EXISTS security_company_read_scope ON public.companies;
CREATE POLICY security_company_read_scope ON public.companies FOR SELECT TO authenticated
 USING (public.security_can_view_company(id));
DROP POLICY IF EXISTS security_company_read_guard ON public.companies;
CREATE POLICY security_company_read_guard ON public.companies AS RESTRICTIVE FOR SELECT TO authenticated
 USING (public.security_can_view_company(id));
DROP POLICY IF EXISTS security_company_update_guard ON public.companies;
CREATE POLICY security_company_update_guard ON public.companies AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (public.security_company_manager(id) AND public.my_tenant_access()='active')
 WITH CHECK (public.security_company_manager(id) AND public.my_tenant_access()='active');

-- Invitation secrets are not ordinary company-profile fields. Avoid SELECT *.
REVOKE SELECT, UPDATE ON public.companies FROM PUBLIC, anon, authenticated;
DO $$ DECLARE cols text; visible text; BEGIN
 SELECT string_agg(quote_ident(attname), ',') INTO cols FROM pg_attribute
 WHERE attrelid='public.companies'::regclass AND attnum>0 AND NOT attisdropped;
 EXECUTE 'REVOKE SELECT ('||cols||'), UPDATE ('||cols||') ON public.companies FROM PUBLIC, anon, authenticated';
 SELECT string_agg(quote_ident(attname), ',') INTO visible FROM pg_attribute
 WHERE attrelid='public.companies'::regclass AND attnum>0 AND NOT attisdropped
   AND attname NOT IN ('invite_code','staff_invite_code');
 EXECUTE 'GRANT SELECT ('||visible||') ON public.companies TO authenticated';
END $$;
GRANT UPDATE (name, representative_name, address, registration_number) ON public.companies TO authenticated;

CREATE OR REPLACE FUNCTION public.security_update_member_role(p_profile uuid,p_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor public.profiles; target public.profiles;
BEGIN
 SELECT * INTO actor FROM public.profiles WHERE id=auth.uid();
 IF actor.id IS NULL OR actor.company_id IS NULL OR actor.role NOT IN ('owner','admin')
   OR public.my_tenant_access()<>'active' THEN
   RAISE EXCEPTION '管理権限が必要です' USING ERRCODE='42501'; END IF;
 IF p_role IS NULL OR p_role NOT IN ('admin','member') THEN
   RAISE EXCEPTION '変更可能な権限は管理者・メンバーです' USING ERRCODE='22023'; END IF;
 SELECT * INTO target FROM public.profiles WHERE id=p_profile FOR UPDATE;
 IF target.id IS NULL OR target.company_id IS DISTINCT FROM actor.company_id
   OR target.id=actor.id OR target.role='owner' OR target.is_system_admin IS TRUE
   OR target.is_franchise_admin IS TRUE THEN
   RAISE EXCEPTION '対象メンバーの権限は変更できません' USING ERRCODE='42501'; END IF;
 UPDATE public.profiles SET role=p_role WHERE id=target.id;
END $$;
REVOKE ALL ON FUNCTION public.security_update_member_role(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.security_update_member_role(uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.security_get_invite_codes(p_company uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NOT public.security_company_manager(p_company) THEN
   RAISE EXCEPTION '管理権限が必要です' USING ERRCODE='42501'; END IF;
 RETURN (SELECT jsonb_build_object('inviteCode',c.invite_code,'staffInviteCode',c.staff_invite_code)
   FROM public.companies c WHERE c.id=p_company);
END $$;
REVOKE ALL ON FUNCTION public.security_get_invite_codes(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.security_get_invite_codes(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.security_rotate_invite_code(p_company uuid,p_kind text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result text:=replace(gen_random_uuid()::text,'-','');
BEGIN
 IF NOT public.security_company_manager(p_company) OR public.my_tenant_access()<>'active' THEN
   RAISE EXCEPTION '管理権限が必要です' USING ERRCODE='42501'; END IF;
 IF p_kind='staff' THEN UPDATE public.companies SET staff_invite_code=result WHERE id=p_company;
 ELSIF p_kind='customer' THEN UPDATE public.companies SET invite_code=result WHERE id=p_company;
 ELSE RAISE EXCEPTION '招待の種類を確認してください' USING ERRCODE='22023'; END IF;
 IF NOT FOUND THEN RAISE EXCEPTION '会社が見つかりません'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.security_rotate_invite_code(uuid,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.security_rotate_invite_code(uuid,text) TO authenticated;

-- Code holders receive only invitation-preview fields, never table access/codes.
CREATE OR REPLACE FUNCTION public.lookup_company_invitation(p_code text,p_kind text)
RETURNS TABLE(id uuid,name text,company_type text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT c.id,c.name,c.company_type FROM public.companies c
 WHERE p_code ~ '^[A-Za-z0-9_-]{6,128}$' AND c.is_active IS TRUE AND
   ((p_kind='staff' AND c.staff_invite_code=p_code) OR (p_kind='customer' AND c.invite_code=p_code))
 LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.lookup_company_invitation(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lookup_company_invitation(text,text) TO anon, authenticated;

-- Invitation and payment-integration mutations require a company manager.
DROP POLICY IF EXISTS security_invitation_manager ON public.company_invitations;
CREATE POLICY security_invitation_manager ON public.company_invitations AS RESTRICTIVE FOR ALL TO authenticated
 USING (public.security_company_manager(company_id))
 WITH CHECK (public.security_company_manager(company_id) AND role IN ('admin','member') AND created_by=auth.uid());
DO $$ DECLARE command text; BEGIN
 FOREACH command IN ARRAY ARRAY['insert','update','delete'] LOOP
   EXECUTE format('DROP POLICY IF EXISTS %I ON public.company_payment_integrations','security_manager_'||command);
   EXECUTE format('CREATE POLICY %I ON public.company_payment_integrations AS RESTRICTIVE FOR %s TO authenticated %s',
     'security_manager_'||command,command,
     CASE command WHEN 'insert' THEN 'WITH CHECK (public.security_company_manager(company_id))'
       WHEN 'update' THEN 'USING (public.security_company_manager(company_id)) WITH CHECK (public.security_company_manager(company_id))'
       ELSE 'USING (public.security_company_manager(company_id))' END);
 END LOOP;
END $$;

-- Keep public asset URLs, but restrict every write to a manager's own folder.
DO $$ DECLARE command text; predicate text; BEGIN
 predicate:='bucket_id <> ''company_assets'' OR (split_part(name,''/'',1)=public.get_my_company_id()::text AND public.security_company_manager(public.get_my_company_id()) AND public.my_tenant_access()=''active'')';
 FOREACH command IN ARRAY ARRAY['insert','update','delete'] LOOP
   EXECUTE format('DROP POLICY IF EXISTS %I ON storage.objects','security_company_assets_'||command);
   EXECUTE format('CREATE POLICY %I ON storage.objects AS RESTRICTIVE FOR %s TO authenticated %s',
     'security_company_assets_'||command,command,
     CASE command WHEN 'insert' THEN 'WITH CHECK ('||predicate||')'
       WHEN 'update' THEN 'USING ('||predicate||') WITH CHECK ('||predicate||')'
       ELSE 'USING ('||predicate||')' END);
 END LOOP;
END $$;

-- Close the phase-2 contract gap without changing service-side settlement writes.
DO $$ DECLARE target text; command text; predicate text; BEGIN
 FOREACH target IN ARRAY ARRAY['bank_accounts','tax_rates','company_invitations'] LOOP
   EXECUTE format('DROP TRIGGER IF EXISTS pos_phase2_guard_write ON public.%I',target);
   EXECUTE format('CREATE TRIGGER pos_phase2_guard_write BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.pos_phase2_guard_write()',target);
   FOREACH command IN ARRAY ARRAY['select','insert','update','delete'] LOOP
     predicate:=CASE WHEN command='select' THEN 'public.my_tenant_access()<>''suspended''' ELSE 'public.my_tenant_access()=''active''' END;
     EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I','security_contract_'||command,target);
     EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR %s TO authenticated %s',
       'security_contract_'||command,target,command,
       CASE command WHEN 'insert' THEN 'WITH CHECK ('||predicate||')'
         WHEN 'update' THEN 'USING ('||predicate||') WITH CHECK ('||predicate||')'
         ELSE 'USING ('||predicate||')' END);
   END LOOP;
 END LOOP;
END $$;
COMMIT;
NOTIFY pgrst,'reload schema';
