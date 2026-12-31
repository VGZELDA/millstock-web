
BEGIN;

DO $$
DECLARE
  fn text;
  updated_fn text;
  old_code text :=
    'unnest(array[''main'',''end_cutting'',''under_over''])';
  new_code text :=
    'unnest(array[''miss_roll'',''end_cutting'',''under_over''])';
BEGIN
  fn := pg_get_functiondef(
    'public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)'::regprocedure
  );

  IF position(old_code IN fn) = 0 THEN
    RAISE EXCEPTION 'Expected destination code not found. No changes made.';
  END IF;

  updated_fn := replace(fn, old_code, new_code);

  IF updated_fn = fn THEN
    RAISE EXCEPTION 'Replacement failed. No changes made.';
  END IF;

  EXECUTE updated_fn;

  RAISE NOTICE 'MISS ROLL destination correction applied.';
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
