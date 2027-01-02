BEGIN;

CREATE TABLE IF NOT EXISTS public.transfer_edit_audit (
  audit_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_id text NOT NULL,
  actor_user_id uuid,
  before_data jsonb NOT NULL,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS transfer_edit_audit_txn_idx
  ON public.transfer_edit_audit(txn_id, created_at DESC);

ALTER TABLE public.transfer_edit_audit ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.transfer_edit_audit
  FROM PUBLIC, anon, authenticated;

GRANT ALL ON public.transfer_edit_audit TO service_role;


CREATE OR REPLACE FUNCTION public.millstock_transfer_get(
  p_user_id uuid,
  p_session_id uuid,
  p_txn_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  u public.profiles;
  tx public.transactions;
  src public.stock_items;
  dst public.stock_items;
BEGIN
  SELECT * INTO u
  FROM public.profiles
  WHERE user_id = p_user_id AND status = 'approved';

  PERFORM public.ms_assert(FOUND,
    'Access removed or awaiting approval', 401);

  PERFORM public.ms_assert(
    EXISTS (
      SELECT 1 FROM public.app_sessions
      WHERE session_id = p_session_id AND user_id = u.user_id
    ),
    'Session revoked. Sign in again.', 401
  );

  PERFORM public.ms_need(u, ARRAY['view_history']);

  SELECT * INTO tx
  FROM public.transactions
  WHERE txn_id = p_txn_id;

  PERFORM public.ms_assert(FOUND, 'Entry not found', 404);
  PERFORM public.ms_assert(
    tx.type = 'transfer' AND tx.to_item_id IS NOT NULL,
    'This entry is not an editable transfer', 422
  );

  SELECT * INTO src
  FROM public.stock_items
  WHERE item_id = tx.item_id;

  SELECT * INTO dst
  FROM public.stock_items
  WHERE item_id = tx.to_item_id;

  PERFORM public.ms_assert(src.item_id IS NOT NULL,
    'Source stock item was not found', 409);
  PERFORM public.ms_assert(dst.item_id IS NOT NULL,
    'Destination stock item was not found', 409);

  RETURN jsonb_build_object(
    'transaction', to_jsonb(tx),
    'source', to_jsonb(src),
    'destination', to_jsonb(dst)
  );
END;
$$;


CREATE OR REPLACE FUNCTION public.millstock_transfer_edit(
  p_user_id uuid,
  p_session_id uuid,
  p_txn_id text,
  p_body jsonb,
  p_timezone text DEFAULT 'Asia/Kolkata'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  u public.profiles;
  tx public.transactions;
  src public.stock_items;
  old_dst public.stock_items;
  new_dst public.stock_items;

  new_width numeric;
  new_thickness numeric;
  new_length numeric;
  new_grade text;
  new_weight numeric;
  delta numeric;
  new_date date;
  new_note text;

  source_after numeric;
  old_destination_after numeric;
  new_destination_after numeric;

  before_json jsonb;
  after_json jsonb;
BEGIN
  -- Same global lock used by the normal MILLSTOCK write API.
  PERFORM pg_advisory_xact_lock(68714522);

  SELECT * INTO u
  FROM public.profiles
  WHERE user_id = p_user_id AND status = 'approved';

  PERFORM public.ms_assert(FOUND,
    'Access removed or awaiting approval', 401);

  PERFORM public.ms_assert(
    EXISTS (
      SELECT 1 FROM public.app_sessions
      WHERE session_id = p_session_id AND user_id = u.user_id
    ),
    'Session revoked. Sign in again.', 401
  );

  PERFORM public.ms_assert(
    NOT u.must_change_password,
    'Change your temporary password before continuing.', 403
  );

  PERFORM public.ms_need(u, ARRAY['txn_edit']);

  SELECT * INTO tx
  FROM public.transactions
  WHERE txn_id = p_txn_id
  FOR UPDATE;

  PERFORM public.ms_assert(FOUND, 'Entry not found', 404);
  PERFORM public.ms_assert(
    tx.type = 'transfer' AND tx.to_item_id IS NOT NULL,
    'This entry is not an editable transfer', 422
  );

  SELECT * INTO src
  FROM public.stock_items
  WHERE item_id = tx.item_id
  FOR UPDATE;

  SELECT * INTO old_dst
  FROM public.stock_items
  WHERE item_id = tx.to_item_id
  FOR UPDATE;

  PERFORM public.ms_assert(src.item_id IS NOT NULL,
    'Source stock item was not found', 409);
  PERFORM public.ms_assert(old_dst.item_id IS NOT NULL,
    'Destination stock item was not found', 409);

  new_width := NULLIF(p_body->>'target_width', '')::numeric;
  new_thickness := NULLIF(p_body->>'target_thickness', '')::numeric;
  new_length := NULLIF(p_body->>'target_length', '')::numeric;
  new_grade := upper(trim(coalesce(p_body->>'target_grade', '')));

  PERFORM public.ms_assert(
    new_width IS NOT NULL AND new_thickness IS NOT NULL
    AND new_width >= 0 AND new_thickness >= 0
    AND (
      (new_width > 0 AND new_thickness > 0)
      OR (new_width = 0 AND new_thickness = 0)
    )
    AND (new_length IS NULL OR new_length > 0),
    'Enter valid destination dimensions.'
  );

  PERFORM public.ms_assert(
    length(new_grade) BETWEEN 1 AND 100,
    'Destination grade is required (maximum 100 characters).'
  );

  new_weight := public.ms_weight(p_body->'weight_mt', true);
  new_date := public.ms_date(p_body->>'date', p_timezone);
  new_note := NULLIF(trim(coalesce(p_body->>'note', '')), '');

  PERFORM public.ms_assert(
    new_note IS NULL OR length(new_note) <= 1000,
    'Note must be 1000 characters or fewer.'
  );

  delta := new_weight - tx.weight_mt;

  -- The source identity is deliberately never changed.
  source_after := src.weight_mt - delta;

  PERFORM public.ms_assert(
    source_after >= 0,
    'Insufficient source stock for this increased transfer.', 409
  );

  -- Find/create the corrected destination item in the original
  -- destination category. The category itself is not changed here.
  new_dst := public.ms_find(
    new_width,
    new_thickness,
    new_length,
    new_grade,
    tx.to_category
  );

  SELECT * INTO new_dst
  FROM public.stock_items
  WHERE item_id = new_dst.item_id
  FOR UPDATE;

  IF new_dst.item_id = old_dst.item_id THEN
    new_destination_after := old_dst.weight_mt + delta;

    PERFORM public.ms_assert(
      new_destination_after >= 0,
      'Destination stock would become negative.', 409
    );

    old_destination_after := new_destination_after;
  ELSE
    old_destination_after := old_dst.weight_mt - tx.weight_mt;
    new_destination_after := new_dst.weight_mt + new_weight;

    PERFORM public.ms_assert(
      old_destination_after >= 0,
      'Old destination stock would become negative.', 409
    );

    PERFORM public.ms_assert(
      new_destination_after >= 0,
      'New destination stock would become negative.', 409
    );
  END IF;

  before_json := jsonb_build_object(
    'txn_id', tx.txn_id,
    'source_item_id', tx.item_id,
    'old_destination_item_id', tx.to_item_id,
    'old_destination_category', tx.to_category,
    'weight_mt', tx.weight_mt,
    'date', tx.date,
    'note', tx.note
  );

  -- Apply the source quantity correction.
  PERFORM public.ms_inc(tx.item_id, -delta);

  IF new_dst.item_id = old_dst.item_id THEN
    PERFORM public.ms_inc(old_dst.item_id, delta);
  ELSE
    -- Remove only this transfer's old quantity from the old destination.
    PERFORM public.ms_inc(old_dst.item_id, -tx.weight_mt);

    -- Add the corrected transfer quantity to the new destination.
    PERFORM public.ms_inc(new_dst.item_id, new_weight);
  END IF;

  UPDATE public.transactions
  SET
    weight_mt = new_weight,
    to_item_id = new_dst.item_id,
    date = new_date,
    note = new_note
  WHERE txn_id = tx.txn_id
  RETURNING * INTO tx;

  after_json := jsonb_build_object(
    'txn_id', tx.txn_id,
    'source_item_id', tx.item_id,
    'destination_item_id', tx.to_item_id,
    'destination_width', new_dst.width,
    'destination_thickness', new_dst.thickness,
    'destination_length', new_dst.length,
    'destination_grade', new_dst.grade,
    'destination_category', new_dst.category,
    'weight_mt', tx.weight_mt,
    'date', tx.date,
    'note', tx.note
  );

  INSERT INTO public.transfer_edit_audit(
    txn_id, actor_user_id, before_data, after_data
  )
  VALUES (
    tx.txn_id, u.user_id, before_json, after_json
  );

  -- Migration 021's trigger rebuilds source and destination snapshots.
  RETURN jsonb_build_object(
    'transaction', to_jsonb(tx),
    'source', to_jsonb(public.ms_item(tx.item_id)),
    'destination', to_jsonb(public.ms_item(tx.to_item_id)),
    'old_destination_item_id', old_dst.item_id
  );
END;
$$;


REVOKE EXECUTE ON FUNCTION public.millstock_transfer_get(uuid,uuid,text)
  FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.millstock_transfer_edit(uuid,uuid,text,jsonb,text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.millstock_transfer_get(uuid,uuid,text)
  TO service_role;

GRANT EXECUTE ON FUNCTION public.millstock_transfer_edit(uuid,uuid,text,jsonb,text)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
