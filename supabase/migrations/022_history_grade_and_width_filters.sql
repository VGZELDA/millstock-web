-- 022_history_grade_and_width_filters.sql
-- Updates the existing millstock_api function without changing stock or transaction data.
BEGIN;

DO $migration$
DECLARE
  fn text;
  updated_fn text;
  old_grade text := $old$
      (nullif(p_query->>'grade','') is null or t.grade_key=regexp_replace(upper(p_query->>'grade'),'[^A-Z0-9]','','g')) and
$old$;
  new_grade text := $new$
      (
        coalesce(nullif(p_query->>'grades',''), nullif(p_query->>'grade','')) is null
        or exists (
          select 1
          from unnest(string_to_array(
            coalesce(nullif(p_query->>'grades',''), p_query->>'grade'), ','
          )) as selected_grade(value)
          where t.grade_key = regexp_replace(upper(trim(selected_grade.value)), '[^A-Z0-9]', '', 'g')
        )
      ) and
$new$;
  old_size text := $old$
      (nullif(p_query->>'q','') is null or public.ms_size_key(t.size_label) like public.ms_size_key(p_query->>'q')||'%');
$old$;
  new_size text := $new$
      (
        nullif(trim(p_query->>'q'), '') is null
        or
        case
          when trim(p_query->>'q') ~ '^[[:space:]]*(>=|<=|>|<|=)?[[:space:]]*[0-9]+([.][0-9]+)?([[:space:]]*([xX*].*)?)?$'
          then
            case coalesce(
              (regexp_match(trim(p_query->>'q'),
                '^[[:space:]]*(>=|<=|>|<|=)?[[:space:]]*([0-9]+([.][0-9]+)?)'))[1],
              '='
            )
              when '>' then
                nullif(substring(t.size_label from '^[[:space:]]*([0-9]+([.][0-9]+)?)'), '')::numeric >
                (regexp_match(trim(p_query->>'q'),
                  '^[[:space:]]*(>=|<=|>|<|=)?[[:space:]]*([0-9]+([.][0-9]+)?)'))[2]::numeric
              when '<' then
                nullif(substring(t.size_label from '^[[:space:]]*([0-9]+([.][0-9]+)?)'), '')::numeric <
                (regexp_match(trim(p_query->>'q'),
                  '^[[:space:]]*(>=|<=|>|<|=)?[[:space:]]*([0-9]+([.][0-9]+)?)'))[2]::numeric
              when '>=' then
                nullif(substring(t.size_label from '^[[:space:]]*([0-9]+([.][0-9]+)?)'), '')::numeric >=
                (regexp_match(trim(p_query->>'q'),
                  '^[[:space:]]*(>=|<=|>|<|=)?[[:space:]]*([0-9]+([.][0-9]+)?)'))[2]::numeric
              when '<=' then
                nullif(substring(t.size_label from '^[[:space:]]*([0-9]+([.][0-9]+)?)'), '')::numeric <=
                (regexp_match(trim(p_query->>'q'),
                  '^[[:space:]]*(>=|<=|>|<|=)?[[:space:]]*([0-9]+([.][0-9]+)?)'))[2]::numeric
              else
                nullif(substring(t.size_label from '^[[:space:]]*([0-9]+([.][0-9]+)?)'), '')::numeric =
                (regexp_match(trim(p_query->>'q'),
                  '^[[:space:]]*(>=|<=|>|<|=)?[[:space:]]*([0-9]+([.][0-9]+)?)'))[2]::numeric
            end
          else
            public.ms_size_key(t.size_label) like public.ms_size_key(p_query->>'q')||'%'
        end
      );
$new$;
BEGIN
  fn := pg_get_functiondef(
    'public.millstock_api(uuid,uuid,text,text,jsonb,jsonb,text)'::regprocedure
  );
  IF position(old_grade IN fn) = 0 THEN
    RAISE EXCEPTION 'Expected single-grade History filter not found. No changes made.';
  END IF;
  IF position(old_size IN fn) = 0 THEN
    RAISE EXCEPTION 'Expected size History filter not found. No changes made.';
  END IF;
  updated_fn := replace(fn, old_grade, new_grade);
  updated_fn := replace(updated_fn, old_size, new_size);
  IF updated_fn = fn THEN
    RAISE EXCEPTION 'History filter replacement failed. No changes made.';
  END IF;
  EXECUTE updated_fn;
  RAISE NOTICE 'History multi-grade and numerical-width filters updated.';
END;
$migration$;

NOTIFY pgrst, 'reload schema';
COMMIT;
