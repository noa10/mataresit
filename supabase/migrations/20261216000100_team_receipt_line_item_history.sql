-- Snapshot selected fields from committed line-item writes. Keep line-item history
-- private to the original owner while they still own and can access the team receipt.
CREATE POLICY receipt_line_item_history_owner_read ON public.receipt_edit_history
  AS RESTRICTIVE FOR SELECT TO authenticated USING (
    NOT (changes ? 'line_items')
    OR EXISTS (
      SELECT 1 FROM public.receipts r
      WHERE r.id = receipt_edit_history.receipt_id
        AND r.user_id = (SELECT auth.uid())
        AND receipt_edit_history.actor_id = r.user_id
    )
  );

CREATE FUNCTION public.capture_team_receipt_line_item_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_receipt_id uuid;
  v_team_id uuid;
  v_before jsonb := '[]'::jsonb;
  v_after jsonb := '[]'::jsonb;
BEGIN
  IF v_actor IS NULL OR pg_catalog.current_setting('role', true) IS DISTINCT FROM 'authenticated' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Do not attach old values to another receipt or log metadata-only changes.
    IF OLD.receipt_id IS DISTINCT FROM NEW.receipt_id OR
       (OLD.description IS NOT DISTINCT FROM NEW.description AND OLD.amount IS NOT DISTINCT FROM NEW.amount) THEN
      RETURN NULL;
    END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    v_receipt_id := OLD.receipt_id;
    v_before := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('description', OLD.description, 'amount', OLD.amount));
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_receipt_id := NEW.receipt_id;
    v_after := pg_catalog.jsonb_build_array(
      pg_catalog.jsonb_build_object('description', NEW.description, 'amount', NEW.amount));
  END IF;

  SELECT r.team_id INTO v_team_id FROM public.receipts r
    WHERE r.id = v_receipt_id AND r.user_id = v_actor;
  IF v_team_id IS NULL THEN RETURN NULL; END IF;

  INSERT INTO public.receipt_edit_history (receipt_id, team_id, actor_id, changes)
  VALUES (v_receipt_id, v_team_id, v_actor,
    pg_catalog.jsonb_build_object('line_items', pg_catalog.jsonb_build_object('before', v_before, 'after', v_after)));
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.capture_team_receipt_line_item_history() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER capture_team_receipt_line_item_history
  AFTER INSERT OR UPDATE OR DELETE ON public.line_items FOR EACH ROW
  EXECUTE FUNCTION public.capture_team_receipt_line_item_history();
