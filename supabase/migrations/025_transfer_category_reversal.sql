
BEGIN;

DO $$
DECLARE
  function_sql text;
  corrected_sql text;
  old_condition text := ' AND new_category <> tx.category';
BEGIN
  SELECT pg_get_functiondef(
    'public.millstock_transfer_edit(uuid,uuid,text,jsonb,text)'::regprocedure
  )
  INTO function_sql;

  IF position(old_condition IN function_sql) = 0 THEN
    RAISE EXCEPTION
      'Expected category restriction was not found. Migration stopped without changing the function.';
  END IF;

  corrected_sql := replace(function_sql, old_condition, '');

  EXECUTE corrected_sql;
END;
$$;

REVOKE EXECUTE ON FUNCTION
  public.millstock_transfer_edit(uuid,uuid,text,jsonb,text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.millstock_transfer_edit(uuid,uuid,text,jsonb,text)
  TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
