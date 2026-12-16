-- Capture authenticated scalar edits from any client that writes a team receipt.
-- This is current-receipt history, not retained history for deleted or moved receipts.
CREATE TABLE public.receipt_edit_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receipt_id uuid NOT NULL REFERENCES public.receipts(id) ON DELETE CASCADE,
  team_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  changes jsonb NOT NULL
);
CREATE INDEX receipt_edit_history_receipt_order_idx
  ON public.receipt_edit_history (receipt_id, recorded_at DESC, id DESC);

ALTER TABLE public.receipt_edit_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.receipt_edit_history FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON SEQUENCE public.receipt_edit_history_id_seq FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.receipt_edit_history TO authenticated;
CREATE POLICY receipt_edit_history_read ON public.receipt_edit_history
  FOR SELECT TO authenticated USING (
    public.is_team_member(team_id, (SELECT auth.uid()), 'viewer'::public.team_member_role)
    AND EXISTS (
      SELECT 1 FROM public.team_members tm
      WHERE tm.team_id = receipt_edit_history.team_id
        AND tm.user_id = (SELECT auth.uid())
        AND tm.removal_scheduled_at IS NULL
    )
    AND EXISTS (
      SELECT 1 FROM public.receipts r
      WHERE r.id = receipt_edit_history.receipt_id AND r.team_id = receipt_edit_history.team_id
    )
  );

CREATE FUNCTION public.capture_team_receipt_edit_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_old jsonb;
  v_new jsonb;
  v_changes jsonb;
BEGIN
  -- Do not attribute server jobs, changes to personal receipts, or a team transfer
  -- to a person or copy data between team histories.
  IF v_actor IS NULL OR pg_catalog.current_setting('role', true) IS DISTINCT FROM 'authenticated'
     OR NEW.team_id IS NULL OR OLD.team_id IS DISTINCT FROM NEW.team_id
     OR OLD.id IS DISTINCT FROM NEW.id THEN
    RETURN NEW;
  END IF;

  v_old := pg_catalog.to_jsonb(OLD);
  v_new := pg_catalog.to_jsonb(NEW);
  SELECT pg_catalog.jsonb_object_agg(
      key, pg_catalog.jsonb_build_object('before', v_old -> key, 'after', v_new -> key)
    )
    INTO v_changes
    FROM pg_catalog.unnest(
      ARRAY['merchant','date','total','tax','currency','payment_method','predicted_category','custom_category_id','status']::text[]
    ) AS fields(key)
   WHERE (v_old -> key) IS DISTINCT FROM (v_new -> key);

  IF v_changes IS NOT NULL THEN
    INSERT INTO public.receipt_edit_history(receipt_id, team_id, actor_id, changes)
      VALUES (NEW.id, NEW.team_id, v_actor, v_changes);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.capture_team_receipt_edit_history() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER capture_team_receipt_edit_history
  AFTER UPDATE ON public.receipts FOR EACH ROW
  EXECUTE FUNCTION public.capture_team_receipt_edit_history();
