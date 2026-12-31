-- MILLSTOCK migration 021
-- Rebuild historical stock snapshots whenever ledger rows are inserted,
-- edited or deleted. The current stock balance is the anchor, so the
-- 27-10-2026 opening-stock baseline and opening-import delta rows are preserved.

BEGIN;

ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS balance_after_to numeric(18,3);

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

  IF NOT FOUND THEN RETURN; END IF;

  WITH events AS (
    SELECT t.txn_id, t.date AS event_date, t.created_at AS event_created_at,
      CASE WHEN t.type IN ('sale','transfer','weight_loss') THEN -t.weight_mt ELSE t.weight_mt END AS movement,
      false AS is_destination
    FROM public.transactions t
    WHERE t.item_id = p_item_id AND t.item_id <> 'furnace_loss_report'
    UNION ALL
    SELECT t.txn_id, t.date, t.created_at, t.weight_mt, true
    FROM public.transactions t
    WHERE t.type = 'transfer' AND t.to_item_id = p_item_id
  ), snapshots AS (
    SELECT txn_id, is_destination,
      current_balance - COALESCE(SUM(movement) OVER (
        ORDER BY event_date, event_created_at, txn_id, is_destination
        ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING
      ), 0) AS calculated_balance
    FROM events
  )
  UPDATE public.transactions t
  SET balance_after = CASE WHEN s.is_destination = false THEN s.calculated_balance ELSE t.balance_after END,
      balance_after_to = CASE WHEN s.is_destination = true THEN s.calculated_balance ELSE t.balance_after_to END
  FROM snapshots s
  WHERE t.txn_id = s.txn_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.ms_refresh_transaction_balances()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Ignore snapshot-only updates made by the rebuild function itself.
  IF TG_OP = 'UPDATE'
     AND OLD.item_id IS NOT DISTINCT FROM NEW.item_id
     AND OLD.to_item_id IS NOT DISTINCT FROM NEW.to_item_id
     AND OLD.type IS NOT DISTINCT FROM NEW.type
     AND OLD.weight_mt IS NOT DISTINCT FROM NEW.weight_mt
     AND OLD.date IS NOT DISTINCT FROM NEW.date THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.item_id <> 'furnace_loss_report' THEN
      PERFORM public.ms_rebuild_item_balances(OLD.item_id);
    END IF;
    IF OLD.type = 'transfer' AND OLD.to_item_id IS NOT NULL THEN
      PERFORM public.ms_rebuild_item_balances(OLD.to_item_id);
    END IF;
    RETURN NULL;
  END IF;

  IF NEW.item_id <> 'furnace_loss_report' THEN
    PERFORM public.ms_rebuild_item_balances(NEW.item_id);
  END IF;
  IF NEW.type = 'transfer' AND NEW.to_item_id IS NOT NULL THEN
    PERFORM public.ms_rebuild_item_balances(NEW.to_item_id);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.item_id <> 'furnace_loss_report' AND OLD.item_id IS DISTINCT FROM NEW.item_id THEN
      PERFORM public.ms_rebuild_item_balances(OLD.item_id);
    END IF;
    IF OLD.type = 'transfer' AND OLD.to_item_id IS NOT NULL
       AND OLD.to_item_id IS DISTINCT FROM NEW.to_item_id THEN
      PERFORM public.ms_rebuild_item_balances(OLD.to_item_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS ms_refresh_transaction_balances ON public.transactions;
CREATE TRIGGER ms_refresh_transaction_balances
AFTER INSERT OR UPDATE OR DELETE ON public.transactions
FOR EACH ROW EXECUTE FUNCTION public.ms_refresh_transaction_balances();

-- Backfill existing source and destination transfer snapshots.
DO $$
DECLARE item record;
BEGIN
  FOR item IN SELECT item_id FROM public.stock_items LOOP
    PERFORM public.ms_rebuild_item_balances(item.item_id);
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.ms_rebuild_item_balances(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ms_rebuild_item_balances(text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.ms_refresh_transaction_balances() FROM public, anon, authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

