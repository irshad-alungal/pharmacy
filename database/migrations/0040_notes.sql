-- =============================================================================
-- 0040  Notes & customer medicine requests (version 83)
-- Run once in the Supabase SQL editor after 0039. Safe to run again.
--
-- One shared notebook for the shop team (Admin and every staff role):
--   • Medicine requests — a customer asks for a medicine that is out of stock:
--     medicine, quantity, customer name / phone, due date. Steps: Requested → Ordered →
--     Arrived (customer can be told on WhatsApp) → Collected. Shows "In stock now" as soon as
--     a purchase brings the medicine in.
--   • Reminders — anything with a due date (call the distributor, pay rent, renew licence …).
--   • Notes — quick points for the team; can be pinned.
-- Every item can have a due date, priority and be assigned to a team member.
-- Delivery staff do not see Notes. Only the person who wrote an item, or Admin, can delete it.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.shop_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id uuid NOT NULL REFERENCES public.branches(id),
  kind text NOT NULL DEFAULT 'note' CHECK (kind IN ('request','reminder','note')),
  title text NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 200),
  details text CHECK (details IS NULL OR length(details) <= 2000),
  medicine_id uuid REFERENCES public.medicines(id) ON DELETE SET NULL,
  medicine_name text CHECK (medicine_name IS NULL OR length(medicine_name) <= 160),
  qty numeric(12,2) CHECK (qty IS NULL OR qty > 0),
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  customer_name text CHECK (customer_name IS NULL OR length(customer_name) <= 120),
  customer_phone text CHECK (customer_phone IS NULL OR length(customer_phone) <= 20),
  due_date date,
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal','high','urgent')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','ordered','arrived','done','cancelled')),
  pinned boolean NOT NULL DEFAULT false,
  assigned_to uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  done_by uuid,
  done_at timestamptz
);
CREATE INDEX IF NOT EXISTS shop_notes_branch_status_idx ON public.shop_notes(branch_id, status, due_date);
CREATE INDEX IF NOT EXISTS shop_notes_medicine_idx ON public.shop_notes(medicine_id) WHERE medicine_id IS NOT NULL;
ALTER TABLE public.shop_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shop_notes FROM anon, authenticated;   -- pages use the functions below

-- Who may use Notes: Admin and every staff role (not delivery staff).
CREATE OR REPLACE FUNCTION public._notes_guard()
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public.my_branch_id();
BEGIN
  IF auth.uid() IS NULL OR v_branch IS NULL THEN RAISE EXCEPTION 'Login and active branch required'; END IF;
  IF COALESCE(public.my_role(), '') NOT IN ('super_admin','admin','admin_staff','pharmacist','billing_staff','billing','inventory_staff','inventory') THEN
    RAISE EXCEPTION 'Not authorised to use Notes';
  END IF;
  RETURN v_branch;
END;
$$;
REVOKE ALL ON FUNCTION public._notes_guard() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public._note_json(n public.shop_notes)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT to_jsonb(n) || jsonb_build_object(
    'created_by_name', (SELECT full_name FROM public.profiles WHERE id = n.created_by),
    'assigned_to_name', (SELECT full_name FROM public.profiles WHERE id = n.assigned_to),
    'done_by_name', (SELECT full_name FROM public.profiles WHERE id = n.done_by),
    'stock', CASE WHEN n.medicine_id IS NULL THEN NULL ELSE
      (SELECT COALESCE(sum(b.qty), 0) FROM public.medicine_batches b WHERE b.medicine_id = n.medicine_id AND b.qty > 0
         AND (b.expiry IS NULL OR b.expiry >= (now() AT TIME ZONE 'Asia/Kolkata')::date)) END,
    'can_delete', n.created_by = auth.uid() OR COALESCE(public.my_role(), '') IN ('super_admin','admin'))
$$;
REVOKE ALL ON FUNCTION public._note_json(public.shop_notes) FROM PUBLIC, anon, authenticated;

-- List. p_status: 'active' (open, ordered, arrived) · 'done' (done, cancelled) · 'all'.
CREATE OR REPLACE FUNCTION public.notes_list(p_status text DEFAULT 'active', p_kind text DEFAULT NULL, p_search text DEFAULT NULL, p_mine boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._notes_guard(); q text := NULLIF(trim(COALESCE(p_search, '')), '');
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(public._note_json(n) ORDER BY n.pinned DESC,
             CASE WHEN n.status IN ('done','cancelled') THEN 1 ELSE 0 END,
             CASE WHEN n.status IN ('done','cancelled') THEN NULL ELSE COALESCE(n.due_date, DATE '9999-12-31') END,
             CASE n.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END,
             COALESCE(n.done_at, n.created_at) DESC)
    FROM public.shop_notes n
    WHERE n.branch_id = v_branch
      AND (p_status = 'all' OR (p_status = 'done' AND n.status IN ('done','cancelled'))
           OR (COALESCE(p_status, 'active') = 'active' AND n.status IN ('open','ordered','arrived')))
      AND (p_kind IS NULL OR n.kind = p_kind)
      AND (NOT p_mine OR n.assigned_to = auth.uid() OR (n.assigned_to IS NULL AND n.created_by = auth.uid()))
      AND (q IS NULL OR concat_ws(' ', n.title, n.details, n.medicine_name, n.customer_name, n.customer_phone) ILIKE '%' || q || '%')
      AND (n.status IN ('open','ordered','arrived') OR n.done_at >= now() - interval '180 days')), '[]'::jsonb);
END;
$$;

-- Create (no id) or update (with id). Any team member may edit.
CREATE OR REPLACE FUNCTION public.note_save(p_note jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_branch uuid := public._notes_guard();
  v_id uuid := NULLIF(p_note->>'id', '')::uuid;
  v_kind text := COALESCE(NULLIF(p_note->>'kind', ''), 'note');
  v_med uuid := NULLIF(p_note->>'medicine_id', '')::uuid;
  v_cust uuid := NULLIF(p_note->>'customer_id', '')::uuid;
  v_assign uuid := NULLIF(p_note->>'assigned_to', '')::uuid;
  v_medname text := NULLIF(trim(COALESCE(p_note->>'medicine_name', '')), '');
  v_title text := NULLIF(trim(COALESCE(p_note->>'title', '')), '');
  v_qty numeric := NULLIF(p_note->>'qty', '')::numeric;
  v_phone text := NULLIF(regexp_replace(COALESCE(p_note->>'customer_phone', ''), '[^0-9+]', '', 'g'), '');
BEGIN
  IF v_kind NOT IN ('request','reminder','note') THEN RAISE EXCEPTION 'Unknown note type'; END IF;
  IF v_med IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.medicines WHERE id = v_med AND branch_id = v_branch) THEN RAISE EXCEPTION 'Medicine not found'; END IF;
  IF v_cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers WHERE id = v_cust AND branch_id = v_branch) THEN RAISE EXCEPTION 'Customer not found'; END IF;
  IF v_assign IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_assign AND branch_id = v_branch AND is_active) THEN RAISE EXCEPTION 'Team member not found'; END IF;
  IF v_kind = 'request' THEN
    IF v_med IS NOT NULL AND v_medname IS NULL THEN SELECT trim(concat_ws(' ', name, strength)) INTO v_medname FROM public.medicines WHERE id = v_med; END IF;
    IF v_medname IS NULL THEN RAISE EXCEPTION 'Enter the medicine the customer asked for'; END IF;
    v_title := COALESCE(v_title, v_medname);
  END IF;
  IF v_title IS NULL THEN RAISE EXCEPTION 'Write the note'; END IF;
  IF v_qty IS NOT NULL AND v_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be more than 0'; END IF;
  IF v_phone IS NOT NULL AND length(regexp_replace(v_phone, '\D', '', 'g')) NOT BETWEEN 10 AND 13 THEN RAISE EXCEPTION 'Phone number should have 10 digits'; END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.shop_notes(branch_id, kind, title, details, medicine_id, medicine_name, qty, customer_id, customer_name, customer_phone,
                                  due_date, priority, pinned, assigned_to, created_by, updated_by)
    VALUES (v_branch, v_kind, left(v_title, 200), NULLIF(trim(COALESCE(p_note->>'details', '')), ''), v_med, v_medname, v_qty, v_cust,
            NULLIF(trim(COALESCE(p_note->>'customer_name', '')), ''), v_phone, NULLIF(p_note->>'due_date', '')::date,
            COALESCE(NULLIF(p_note->>'priority', ''), 'normal'), COALESCE((p_note->>'pinned')::boolean, false), v_assign, auth.uid(), auth.uid())
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.shop_notes SET kind = v_kind, title = left(v_title, 200), details = NULLIF(trim(COALESCE(p_note->>'details', '')), ''),
           medicine_id = v_med, medicine_name = v_medname, qty = v_qty, customer_id = v_cust,
           customer_name = NULLIF(trim(COALESCE(p_note->>'customer_name', '')), ''), customer_phone = v_phone,
           due_date = NULLIF(p_note->>'due_date', '')::date, priority = COALESCE(NULLIF(p_note->>'priority', ''), 'normal'),
           pinned = COALESCE((p_note->>'pinned')::boolean, pinned), assigned_to = v_assign, updated_by = auth.uid(), updated_at = now()
     WHERE id = v_id AND branch_id = v_branch;
    IF NOT FOUND THEN RAISE EXCEPTION 'Note not found'; END IF;
  END IF;
  RETURN v_id;
END;
$$;

-- Move a note along: open → ordered → arrived → done (or cancelled / reopened).
CREATE OR REPLACE FUNCTION public.note_set_status(p_id uuid, p_status text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._notes_guard();
BEGIN
  IF p_status NOT IN ('open','ordered','arrived','done','cancelled') THEN RAISE EXCEPTION 'Unknown status'; END IF;
  UPDATE public.shop_notes SET status = p_status, updated_by = auth.uid(), updated_at = now(),
         done_by = CASE WHEN p_status IN ('done','cancelled') THEN auth.uid() END,
         done_at = CASE WHEN p_status IN ('done','cancelled') THEN now() END
   WHERE id = p_id AND branch_id = v_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Note not found'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.note_toggle_pin(p_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._notes_guard(); v boolean;
BEGIN
  UPDATE public.shop_notes SET pinned = NOT pinned, updated_by = auth.uid(), updated_at = now()
   WHERE id = p_id AND branch_id = v_branch RETURNING pinned INTO v;
  IF NOT FOUND THEN RAISE EXCEPTION 'Note not found'; END IF;
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION public.note_delete(p_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._notes_guard(); n public.shop_notes%rowtype;
BEGIN
  SELECT * INTO n FROM public.shop_notes WHERE id = p_id AND branch_id = v_branch;
  IF NOT FOUND THEN RAISE EXCEPTION 'Note not found'; END IF;
  IF n.created_by <> auth.uid() AND COALESCE(public.my_role(), '') NOT IN ('super_admin','admin') THEN
    RAISE EXCEPTION 'Only the person who wrote this note, or Admin, can delete it. Mark it Done instead.';
  END IF;
  DELETE FROM public.shop_notes WHERE id = p_id;
END;
$$;

-- Counts for the cards at the top and the badge in the menu.
CREATE OR REPLACE FUNCTION public.notes_summary()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._notes_guard(); d date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  RETURN (SELECT jsonb_build_object(
    'open_requests', count(*) FILTER (WHERE kind = 'request' AND status IN ('open','ordered')),
    'arrived', count(*) FILTER (WHERE kind = 'request' AND status = 'arrived'),
    'in_stock_now', count(*) FILTER (WHERE kind = 'request' AND status IN ('open','ordered') AND medicine_id IS NOT NULL
                       AND EXISTS (SELECT 1 FROM public.medicine_batches b WHERE b.medicine_id = n.medicine_id AND b.qty > 0 AND (b.expiry IS NULL OR b.expiry >= d))),
    'overdue', count(*) FILTER (WHERE status IN ('open','ordered','arrived') AND due_date < d),
    'due_today', count(*) FILTER (WHERE status IN ('open','ordered','arrived') AND due_date = d),
    'active', count(*) FILTER (WHERE status IN ('open','ordered','arrived')),
    'mine', count(*) FILTER (WHERE status IN ('open','ordered','arrived') AND assigned_to = auth.uid()),
    'done_7d', count(*) FILTER (WHERE status = 'done' AND done_at >= now() - interval '7 days'))
    FROM public.shop_notes n WHERE n.branch_id = v_branch);
END;
$$;

-- Shortage list: open / ordered medicine requests grouped by medicine (to order from the distributor).
CREATE OR REPLACE FUNCTION public.notes_shortage_list()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._notes_guard();
BEGIN
  RETURN COALESCE((SELECT jsonb_agg(x ORDER BY x.first_due NULLS LAST, x.medicine) FROM (
    SELECT COALESCE(m.name || COALESCE(' ' || m.strength, ''), n.medicine_name) AS medicine,
           sum(COALESCE(n.qty, 0)) AS qty, count(*) AS requests,
           string_agg(DISTINCT COALESCE(n.customer_name, n.customer_phone), ', ') FILTER (WHERE COALESCE(n.customer_name, n.customer_phone) IS NOT NULL) AS customers,
           min(n.due_date) AS first_due, bool_or(n.status = 'ordered') AS ordered
    FROM public.shop_notes n LEFT JOIN public.medicines m ON m.id = n.medicine_id
    WHERE n.branch_id = v_branch AND n.kind = 'request' AND n.status IN ('open','ordered')
    GROUP BY 1) x), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.notes_list(text, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.note_save(jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.note_set_status(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.note_toggle_pin(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.note_delete(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.notes_summary() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.notes_shortage_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notes_list(text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.note_save(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.note_set_status(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.note_toggle_pin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.note_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.notes_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.notes_shortage_list() TO authenticated;

-- Team members a note can be assigned to (Admin and staff of this branch, not delivery staff).
CREATE OR REPLACE FUNCTION public.notes_team()
RETURNS TABLE (id uuid, full_name text, role text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE v_branch uuid := public._notes_guard();
BEGIN
  RETURN QUERY SELECT p.id, p.full_name, r.code::text FROM public.profiles p LEFT JOIN public.roles r ON r.id = p.role_id
   WHERE p.branch_id = v_branch AND p.is_active AND COALESCE(r.code, '') IN ('super_admin','admin','admin_staff','pharmacist','billing_staff','billing','inventory_staff','inventory')
   ORDER BY p.full_name;
END;
$$;
REVOKE ALL ON FUNCTION public.notes_team() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.notes_team() TO authenticated;
