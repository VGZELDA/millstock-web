BEGIN;

DO $migration$
DECLARE
  fn text;
  old_grade text := '(nullif(p_query->>''grade'','''') is null or t.grade_key=regexp_replace(upper(p_query->>''grade''),''[^A-Z0-9]'','''',''g'')) and';
  new_grade text := '(coalesce(nullif(p_query->>''grades'',''''),nullif(p_query->>''grade'','''')) is null or t.grade_key = ANY (SELECT regexp_replace(upper(trim(g.value)),''[^A-Z0-9]'','''',''g'') FROM unnest(string_to_array(coalesce(nullif(p_query->>''grades'',''''),nullif(p_query->>''grade'','''')), '','')) AS g(value))) and';
  old_size text := '(nullif(p_query->>''q'','''') is null or public.ms_size_key(t.size_label) like public.ms_size_key(p_query->>''q'')||''%'');';
  new_size text := '(nullif(p_query->>''q'','''') is null or (case when btrim(p_query->>''q'') ~ ''^[0-9]+([.][0-9]+)?([xX*].*)?$'' then (substring(t.size_label from ''^[[:space:]]*([0-9]+([.][0-9]+)?)''))::numeric = (substring(btrim(p_query->>''q'') from ''^[0-9]+([.][0-9]+)?''))::numeric else public.ms_size_key(t.size_label) like public.ms_size_key(p_query->>''q'')||''%'' end));';
BEGIN
  fn := pg_get_functiondef('public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)'::regprocedure);

  IF position(old_grade in fn) = 0 THEN
    RAISE EXCEPTION 'Expected current single-grade History filter not found. No changes made.';
  END IF;
  IF position(old_size in fn) = 0 THEN
    RAISE EXCEPTION 'Expected current size History filter not found. No changes made.';
  END IF;

  fn := replace(fn, old_grade, new_grade);
  fn := replace(fn, old_size, new_size);
  EXECUTE fn;

  RAISE NOTICE 'History multi-grade and width filters updated.';
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
