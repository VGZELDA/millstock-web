
begin;

create or replace function public.ms_stock_report(
  p_user_id uuid,
  p_session_id uuid,
  p_date_from date,
  p_date_to date
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  u public.profiles;
  result jsonb;
  mismatch_count integer;
  current_total numeric;
begin
  select * into u
  from public.profiles
  where user_id = p_user_id and status = 'approved';

  perform public.ms_assert(found,
    'Access removed or awaiting approval', 401);

  perform public.ms_assert(
    exists (
      select 1 from public.app_sessions
      where session_id = p_session_id and user_id = u.user_id
    ),
    'Session revoked. Sign in again.', 401
  );

  perform public.ms_need(u, array['view_stock','view_history']);

  perform public.ms_assert(
    p_date_from is not null
    and p_date_to is not null
    and p_date_from <= p_date_to,
    'Select a valid report date range.'
  );

  perform public.ms_assert(
    p_date_from >= date '2026-10-27',
    'Historical reporting starts from 27-10-2026.'
  );

  select coalesce(sum(weight_mt), 0)
  into current_total
  from public.stock_items;

  /*
   * Reconcile every current item against its transaction history.
   * A transfer reduces its source item and increases its destination.
   */
  select count(*)
  into mismatch_count
  from public.stock_items i
  left join lateral (
    select coalesce(sum(
      case
        when t.type in ('production','purchase','opening')
          then t.weight_mt
        when t.type in ('sale','weight_loss','transfer')
          then -t.weight_mt
        else 0
      end
    ),0) as source_net
    from public.transactions t
    where t.item_id = i.item_id
  ) src on true
  left join lateral (
    select coalesce(sum(t.weight_mt),0) as incoming
    from public.transactions t
    where t.to_item_id = i.item_id
      and t.type = 'transfer'
  ) dst on true
  where abs(i.weight_mt - (src.source_net + dst.incoming)) > 0.005;

  with items as (
    select
      item_id, width, thickness, length,
      grade, category, weight_mt
    from public.stock_items
  ),
  movements as (
    select
      t.item_id,
      t.date,
      case
        when t.type in ('production','purchase','opening')
          then t.weight_mt
        when t.type in ('sale','weight_loss','transfer')
          then -t.weight_mt
        else 0
      end as signed_mt,
      t.type
    from public.transactions t
    where t.item_id <> 'furnace_loss_report'

    union all

    select
      t.to_item_id,
      t.date,
      t.weight_mt,
      'transfer_in'::text
    from public.transactions t
    where t.type = 'transfer'
      and t.to_item_id is not null
  ),
  sums as (
    select
      i.*,

      coalesce(sum(m.signed_mt)
        filter (where m.date < p_date_from),0) as opening_mt,

      coalesce(sum(m.signed_mt)
        filter (
          where m.date between p_date_from and p_date_to
          and m.type = 'production'
        ),0) as production_mt,

      coalesce(sum(m.signed_mt)
        filter (
          where m.date between p_date_from and p_date_to
          and m.type = 'purchase'
        ),0) as purchase_mt,

      coalesce(-sum(m.signed_mt)
        filter (
          where m.date between p_date_from and p_date_to
          and m.type = 'sale'
        ),0) as sale_mt,

      coalesce(sum(m.signed_mt)
        filter (
          where m.date between p_date_from and p_date_to
          and m.type in ('transfer','transfer_in')
        ),0) as transfer_net_mt,

      coalesce(sum(m.signed_mt)
        filter (
          where m.date between p_date_from and p_date_to
          and m.type = 'weight_loss'
        ),0) as weight_loss_mt,

      coalesce(sum(m.signed_mt)
        filter (
          where m.date between p_date_from and p_date_to
        ),0) as net_movement_mt

    from items i
    left join movements m on m.item_id = i.item_id
    group by
      i.item_id, i.width, i.thickness, i.length,
      i.grade, i.category, i.weight_mt
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'item_id', item_id,
      'width', width,
      'thickness', thickness,
      'length', length,
      'size_label',
        case
          when width = 0 and thickness = 0 then 'Mixed sizes'
          else trim_scale(width)::text || ' x ' ||
               trim_scale(thickness)::text ||
               case
                 when length is null then ''
                 else ' x ' || trim_scale(length)::text
               end || ' mm'
        end,
      'grade', grade,
      'category', category,
      'opening_mt', round(opening_mt,3),
      'production_mt', round(production_mt,3),
      'purchase_mt', round(purchase_mt,3),
      'sale_mt', round(sale_mt,3),
      'transfer_net_mt', round(transfer_net_mt,3),
      'weight_loss_mt', round(weight_loss_mt,3),
      'closing_mt', round(opening_mt + net_movement_mt,3),
      'current_mt', round(weight_mt,3)
    )
    order by category, width, thickness, length, grade
  ), '[]'::jsonb)
  into result
  from sums
  where
    abs(opening_mt + net_movement_mt) > 0.0005
    or abs(production_mt)
      + abs(purchase_mt)
      + abs(sale_mt)
      + abs(transfer_net_mt)
      + abs(weight_loss_mt) > 0.0005;

  return jsonb_build_object(
    'date_from', p_date_from,
    'date_to', p_date_to,
    'rows', result,
    'ledger_reconciled', mismatch_count = 0,
    'unreconciled_item_count', mismatch_count,
    'current_stock_mt', round(current_total,3),
    'ledger_note',
      case
        when mismatch_count = 0
          then 'Current balances reconcile to the transaction ledger.'
        else
          'Some current item balances do not reconcile to the transaction ledger. Historical figures require review.'
      end
  );
end;
$$;

revoke execute on function
  public.ms_stock_report(uuid,uuid,date,date)
  from public, anon, authenticated;

grant execute on function
  public.ms_stock_report(uuid,uuid,date,date)
  to service_role;

notify pgrst, 'reload schema';

commit;
