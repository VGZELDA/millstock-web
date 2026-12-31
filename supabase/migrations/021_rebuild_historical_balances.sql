
-- MILLSTOCK migration 021
-- Rebuild historical balances after individual and bulk transaction edits/deletions.
-- Preserve current stock quantities and the 27-10-2026 opening-stock baseline.

BEGIN;

-- Store the destination-side balance for transfer history.
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS balance_after_to numeric(18,3);

-- Recalculate balances for one stock item, working backwards from current stock.
CREATE OR REPLACE FUNCTION public.ms_rebuild_item_balances(p_item_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current_balance numeric(18,3);
BEGIN
  SELECT weight_mt
    INTO current_balance
  FROM public.stock_items
  WHERE item_id = p_item_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  WITH events AS (
    -- Movements from this item's own transaction rows.
    SELECT
      t.txn_id,
      t.date AS event_date,
      t.created_at AS event_created_at,
      CASE
        WHEN t.type IN ('sale', 'transfer', 'weight_loss')
          THEN -t.weight_mt
        ELSE t.weight_mt
      END AS movement,
      false AS is_destination
    FROM public.transactions t
    WHERE t.item_id = p_item_id
      AND t.item_id <> 'furnace_loss_report'

    UNION ALL

    -- Incoming transfers into this item.
    SELECT
      t.txn_id,
      t.date,
      t.created_at,
      t.weight_mt AS movement,
      true AS is_destination
    FROM public.transactions t
    WHERE t.type = 'transfer'
      AND t.to_item_id = p_item_id
  ),
  snapshots AS (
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
  SET
    balance_after = CASE
      WHEN s.is_destination THEN t.balance_after
      ELSE s.calculated_balance
    END,
    balance_after_to = CASE
      WHEN s.is_destination THEN s.calculated_balance
      ELSE t.balance_after_to
    END
  FROM snapshots s
  WHERE t.txn_id = s.txn_id;
END;
$$;

-- Automatically save destination balance for every new transfer.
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

-- Patch individual transaction edit/delete handling.
-- Preserve the existing API, including migrations 019 and 020.
DO $$
DECLARE
  fn text;
  updated_fn text;

  old_code text := $old$
    if tx.item_id<>'furnace_loss_report' then
      perform public.ms_inc(tx.item_id,case when tx.type in ('sale','transfer','weight_loss') then -delta else delta end);
    end if;
    if tx.type='transfer' and tx.to_item_id is not null then perform public.ms_inc(tx.to_item_id,delta); end if;
    if p_method='DELETE' then delete from public.transactions where txn_id=id; return '{"ok":true}'; end if;
    update public.transactions set weight_mt=w,date=d,note=p_body->>'note',balance_after=balance_after+case when tx.item_id='furnace_loss_report' then 0 when tx.type in ('sale','transfer','weight_loss') then -delta else delta end where txn_id=id returning * into tx;
    return to_jsonb(tx);
$old$;

  new_code text := $new$
    if tx.item_id<>'furnace_loss_report' then
      perform public.ms_inc(
        tx.item_id,
        case when tx.type in ('sale','transfer','weight_loss') then -delta else delta end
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

    -- Return the refreshed transaction, including recalculated balances.
    select * into tx
    from public.transactions
    where txn_id=id;

    return to_jsonb(tx);
$new$;

BEGIN
  fn := pg_get_functiondef(
    'public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)'::regprocedure
  );

  IF position(old_code IN fn) = 0 THEN
    RAISE EXCEPTION
      'Migration stopped: individual transaction block not found. No API changes made.';
  END IF;

  updated_fn := replace(fn, old_code, new_code);

  IF updated_fn = fn THEN
    RAISE EXCEPTION
      'Migration stopped: individual transaction replacement failed.';
  END IF;

  EXECUTE updated_fn;
END;
$$;

-- Patch bulk edit so all affected item histories are rebuilt after the edits.
DO $$
DECLARE
  fn text;
  updated_fn text;

  old_declaration text := $old$
  ids text[]; id text; typ text; new_date date; delta numeric;
$old$;

  new_declaration text := $new$
  ids text[]; id text; typ text; new_date date; delta numeric;
  item_id_to_rebuild text;
$new$;

  old_loop text := $old$
  end loop;
  insert into public.entry_bulk_edits(user_id,user_name,changes) values(u.user_id,u.name,changes) returning edit_id into operation_id;
$old$;

  new_loop text := $new$
  end loop;

  -- Rebuild each affected item's complete chronological history.
  for item_id_to_rebuild in
    select distinct item_id
    from public.transactions
    where txn_id = any(ids)
  loop
    perform public.ms_rebuild_item_balances(item_id_to_rebuild);
  end loop;

  insert into public.entry_bulk_edits(user_id,user_name,changes) values(u.user_id,u.name,changes) returning edit_id into operation_id;
$new$;

BEGIN
  fn := pg_get_functiondef(
    'public.millstock_bulk_edit(uuid,uuid,jsonb,text)'::regprocedure
  );

  IF position(old_declaration IN fn) = 0 THEN
    RAISE EXCEPTION
      'Migration stopped: bulk edit declaration not found.';
  END IF;

  IF position(old_loop IN fn) = 0 THEN
    RAISE EXCEPTION
      'Migration stopped: bulk edit loop not found.';
  END IF;

  fn := replace(fn, old_declaration, new_declaration);
  fn := replace(fn, old_loop, new_loop);

  EXECUTE fn;
END;
$$;

-- Backfill historical balances for all existing stock items.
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
