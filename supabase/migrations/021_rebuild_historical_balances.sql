
-- MILLSTOCK migration 021 - corrected version
-- Rebuild historical balances after transaction edits and deletions.
-- Preserve current stock and the 27-10-2026 opening baseline.

BEGIN;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS balance_after_to numeric(18,3);

-- Rebuild one item's chronological balances from its current stock.
CREATE OR REPLACE FUNCTION public.ms_rebuild_item_balances(p_item_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_balance numeric(18,3);
BEGIN
  SELECT weight_mt INTO current_balance
  FROM public.stock_items
  WHERE item_id = p_item_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Rebuild source-side transaction balances.
  WITH events AS (
    SELECT
      t.txn_id,
      t.date AS event_date,
      t.created_at AS event_created_at,
      CASE
        WHEN t.type IN ('sale','transfer','weight_loss')
          THEN -t.weight_mt
        ELSE t.weight_mt
      END AS movement,
      false AS is_destination
    FROM public.transactions t
    WHERE t.item_id = p_item_id
      AND t.item_id <> 'furnace_loss_report'

    UNION ALL

    SELECT
      t.txn_id,
      t.date,
      t.created_at,
      t.weight_mt,
      true
    FROM public.transactions t
    WHERE t.type = 'transfer'
      AND t.to_item_id = p_item_id
  ),
  balances AS (
    SELECT
      txn_id,
      is_destination,
      current_balance - COALESCE(
        SUM(movement) OVER (
          ORDER BY event_date, event_created_at, txn_id, is_destination
          ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING
        ),
        0
      ) AS calculated_balance
    FROM events
  )
  UPDATE public.transactions t
  SET balance_after = b.calculated_balance
  FROM balances b
  WHERE b.is_destination = false
    AND t.txn_id = b.txn_id;

  -- Rebuild destination-side balances separately.
  WITH events AS (
    SELECT
      t.txn_id,
      t.date AS event_date,
      t.created_at AS event_created_at,
      CASE
        WHEN t.type IN ('sale','transfer','weight_loss')
          THEN -t.weight_mt
        ELSE t.weight_mt
      END AS movement,
      false AS is_destination
    FROM public.transactions t
    WHERE t.item_id = p_item_id
      AND t.item_id <> 'furnace_loss_report'

    UNION ALL

    SELECT
      t.txn_id,
      t.date,
      t.created_at,
      t.weight_mt,
      true
    FROM public.transactions t
    WHERE t.type = 'transfer'
      AND t.to_item_id = p_item_id
  ),
  balances AS (
    SELECT
      txn_id,
      is_destination,
      current_balance - COALESCE(
        SUM(movement) OVER (
          ORDER BY event_date, event_created_at, txn_id, is_destination
          ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING
        ),
        0
      ) AS calculated_balance
    FROM events
  )
  UPDATE public.transactions t
  SET balance_after_to = b.calculated_balance
  FROM balances b
  WHERE b.is_destination = true
    AND t.txn_id = b.txn_id;
END;
$$;

-- New transfers automatically record their destination balance.
CREATE OR REPLACE FUNCTION public.ms_set_transfer_destination_balance()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.type = 'transfer' AND NEW.to_item_id IS NOT NULL THEN
    SELECT weight_mt
    INTO NEW.balance_after_to
    FROM public.stock_items
    WHERE item_id = NEW.to_item_id;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS ms_transfer_destination_balance
ON public.transactions;

CREATE TRIGGER ms_transfer_destination_balance
BEFORE INSERT ON public.transactions
FOR EACH ROW
EXECUTE FUNCTION public.ms_set_transfer_destination_balance();

-- Patch individual transaction edit/delete handling using stable markers.
DO $$
DECLARE
  fn text;
  endpoint_pos integer;
  start_pos integer;
  end_pos integer;
  start_marker text :=
    'if tx.item_id<>' || quote_literal('furnace_loss_report') || ' then';
  endpoint_marker text :=
    'if p_path ~ ' || quote_literal('^/transactions/[^/]+$') || ' then';
  end_marker text := 'return to_jsonb(tx);';

  new_code text := $new$
    if tx.item_id<>'furnace_loss_report' then
      perform public.ms_inc(
        tx.item_id,
        case when tx.type in ('sale','transfer','weight_loss')
          then -delta else delta end
      );
    end if;

    if tx.type='transfer' and tx.to_item_id is not null then
      perform public.ms_inc(tx.to_item_id,delta);
    end if;

    if p_method='DELETE' then
      delete from public.transactions where txn_id=id;

      if tx.item_id<>'furnace_loss_report' then
        perform public.ms_rebuild_item_balances(tx.item_id);
      end if;

      if tx.type='transfer' and tx.to_item_id is not null then
        perform public.ms_rebuild_item_balances(tx.to_item_id);
      end if;

      return '{"ok":true}';
    end if;

    update public.transactions
    set weight_mt=w,
        date=d,
        note=p_body->>'note'
    where txn_id=id;

    if tx.item_id<>'furnace_loss_report' then
      perform public.ms_rebuild_item_balances(tx.item_id);
    end if;

    if tx.type='transfer' and tx.to_item_id is not null then
      perform public.ms_rebuild_item_balances(tx.to_item_id);
    end if;

    select * into tx
    from public.transactions
    where txn_id=id;

    return to_jsonb(tx);
$new$;

BEGIN
  fn := pg_get_functiondef(
    'public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)'::regprocedure
  );

  endpoint_pos := strpos(fn, endpoint_marker);

  IF endpoint_pos = 0 THEN
    RAISE EXCEPTION 'Migration stopped: transaction endpoint not found.';
  END IF;

  start_pos := strpos(
    substring(fn FROM endpoint_pos),
    start_marker
  );

  IF start_pos = 0 THEN
    RAISE EXCEPTION 'Migration stopped: transaction balance block not found.';
  END IF;

  start_pos := endpoint_pos + start_pos - 1;

  end_pos := strpos(
    substring(fn FROM start_pos),
    end_marker
  );

  IF end_pos = 0 THEN
    RAISE EXCEPTION 'Migration stopped: transaction return marker not found.';
  END IF;

  end_pos := start_pos + end_pos - 1;

  fn :=
    substring(fn FROM 1 FOR start_pos - 1)
    || new_code
    || substring(fn FROM end_pos + length(end_marker));

  EXECUTE fn;
END;
$$;

-- Patch bulk edits to rebuild each affected item's history.
DO $$
DECLARE
  fn text;
  marker text := 'insert into public.entry_bulk_edits(';
  pos integer;
  rebuild_code text := $rebuild$
  for id in
    select distinct item_id
    from public.transactions
    where txn_id = any(ids)
  loop
    perform public.ms_rebuild_item_balances(id);
  end loop;

  $rebuild$;
BEGIN
  fn := pg_get_functiondef(
    'public.millstock_bulk_edit(uuid,uuid,jsonb,text)'::regprocedure
  );

  pos := strpos(fn, marker);

  IF pos = 0 THEN
    RAISE EXCEPTION 'Migration stopped: bulk edit audit marker not found.';
  END IF;

  fn :=
    substring(fn FROM 1 FOR pos - 1)
    || rebuild_code
    || substring(fn FROM pos);

  EXECUTE fn;
END;
$$;

-- Backfill historical balances for existing stock items.
DO $$
DECLARE
  item record;
BEGIN
  FOR item IN
    SELECT item_id FROM public.stock_items
  LOOP
    PERFORM public.ms_rebuild_item_balances(item.item_id);
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ms_rebuild_item_balances(text)
FROM public, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.ms_rebuild_item_balances(text)
TO service_role;

REVOKE EXECUTE ON FUNCTION public.ms_set_transfer_destination_balance()
FROM public, anon, authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

