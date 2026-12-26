-- Run in one transaction. Keep the installed historical-visit handler and FIFO routines intact.
lock table public.bookings,public.booking_outcomes in share row exclusive mode;
do $$
declare prior text:=current_setting('search_path');
begin
  perform set_config('search_path','pg_catalog',true);
  if (select count(*) from pg_trigger t join pg_proc f on f.oid=t.tgfoid
    where not t.tgisinternal and t.tgenabled='O' and
    (t.tgrelid,t.tgname,t.tgtype,t.tgfoid,md5(replace(f.prosrc,chr(13),'')),pg_get_triggerdef(t.oid)) in (
      ('public.booking_outcomes'::regclass,'booking_outcomes_sync_inventory',21,'public.sync_minuta_inventory_on_outcome()'::regprocedure,'76a04e6bd64463a0e6fb5fedce3676c6',
       'CREATE TRIGGER booking_outcomes_sync_inventory AFTER INSERT OR UPDATE OF visit_status ON public.booking_outcomes FOR EACH ROW EXECUTE FUNCTION public.sync_minuta_inventory_on_outcome()'),
      ('public.booking_outcomes'::regclass,'zz_visit_material_outcome',29,'public.sync_visit_materials()'::regprocedure,'0397c968da033568ea7e5afc09c4b9e7',
       'CREATE TRIGGER zz_visit_material_outcome AFTER INSERT OR DELETE OR UPDATE OF visit_status ON public.booking_outcomes FOR EACH ROW EXECUTE FUNCTION public.sync_visit_materials()'),
      ('public.bookings'::regclass,'zz_visit_material_booking',17,'public.sync_visit_materials()'::regprocedure,'0397c968da033568ea7e5afc09c4b9e7',
       'CREATE TRIGGER zz_visit_material_booking AFTER UPDATE OF status, service_id, location_id, organization_id ON public.bookings FOR EACH ROW EXECUTE FUNCTION public.sync_visit_materials()')
    ))<>3 then raise exception 'visit_stock_baseline_changed'; end if;
  perform set_config('search_path',prior,true);
end $$;

-- Keep quantities in the restricted inventory audit, never in client-facing booking data.
create function public.visit_stock_plan(p_booking uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('location',b.location_id,'service',b.service_id,
    'materials',case when jsonb_typeof(b.booking_policy_snapshot->'repeat_materials')='array'
      then b.booking_policy_snapshot->'repeat_materials'
      else (select jsonb_agg(jsonb_build_object('item',u.inventory_item_id,'quantity',u.quantity)
        order by u.inventory_item_id) from public.inventory_service_usage u
        where u.organization_id=b.organization_id and u.service_id=b.service_id) end)
  from public.bookings b where b.id=p_booking
$$;

create function public.visit_stock_mark(p_booking uuid,p_action text) returns void
language plpgsql security definer set search_path='' as $$
declare b public.bookings%rowtype; doc jsonb;
begin
  select * into strict b from public.bookings where id=p_booking for update;
  doc:=coalesce(b.booking_policy_snapshot,'{}'::jsonb);
  if p_action in ('consume','resume') then
    if doc ? 'stock_pending' then return; end if;
    perform public.write_minuta_inventory_audit(b.organization_id,'visit_stock_pending',b.id,
      jsonb_build_object('kind',p_action,'plan',public.visit_stock_plan(b.id),'reason','insufficient_stock'));
    doc:=doc||jsonb_build_object('stock_pending',p_action,'stock_skipped',true);
  elsif p_action in ('cancel','settled') then
    if not (doc ? 'stock_pending') then return; end if;
    perform public.write_minuta_inventory_audit(b.organization_id,'visit_stock_'||p_action,b.id,'{}'::jsonb);
    doc:=doc-'stock_pending'-'stock_skipped';
  else raise exception 'invalid_visit_stock_action'; end if;
  update public.bookings set booking_policy_snapshot=doc where id=b.id;
end $$;

create function public.try_visit_stock(p_booking uuid,p_kind text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  -- v82 upserts may add a new row. Hold SHARE across the exception subtransaction.
  perform 1 from public.bookings where id=p_booking for update;
  perform pg_advisory_xact_lock_shared(13000);
  perform pg_advisory_xact_lock(hashtextextended((select organization_id::text from public.bookings where id=p_booking),13001));
  lock table public.inventory_service_usage in share mode;
  -- Subtransaction: any partial movement, layer allocation or cost is rolled back first.
  begin
    if p_kind='consume' then
      perform public.consume_minuta_inventory_for_booking(p_booking);
    elsif p_kind='resume' then
      perform public.apply_visit_materials(p_booking,'resume',gen_random_uuid(),null,null,'Повторное завершение визита');
    else raise exception 'invalid_visit_stock_kind'; end if;
    return true;
  exception when sqlstate '55000' then
    if sqlerrm<>'insufficient_inventory_stock_for_completed_visit' then raise; end if;
  end;
  perform public.visit_stock_mark(p_booking,p_kind);
  return false;
end $$;

create function public.retry_visit_stock(p_booking uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare b public.bookings%rowtype; kind text; original jsonb;
begin
  perform public.get_minuta_inventory_role((select organization_id from public.bookings where id=p_booking));
  select * into strict b from public.bookings where id=p_booking for update;
  perform public.get_minuta_inventory_role(b.organization_id);
  kind:=b.booking_policy_snapshot->>'stock_pending';
  if kind is null then return false; end if;
  if b.status='cancelled' or not exists(select from public.booking_outcomes where booking_id=b.id and visit_status='completed')
    or not exists(select from public.organization_inventory_settings where organization_id=b.organization_id and enabled and auto_deduct_completed_visits)
    then raise exception 'visit_stock_context_changed'; end if;
  perform pg_advisory_xact_lock_shared(13000);
  perform pg_advisory_xact_lock(hashtextextended(b.organization_id::text,13001));
  lock table public.inventory_service_usage in share mode;
  select details into original from public.inventory_audit_log where organization_id=b.organization_id
    and subject_id=b.id and action='visit_stock_pending' order by id desc limit 1;
  if original->>'kind' is distinct from kind or original->'plan' is distinct from public.visit_stock_plan(b.id)
    then raise exception 'visit_stock_plan_changed'; end if;
  if not public.try_visit_stock(b.id,kind) then return false; end if;
  if not exists(select from public.inventory_movements where booking_id=b.id and movement_type='service_use')
    then raise exception 'visit_stock_not_consumed'; end if;
  perform public.visit_stock_mark(b.id,'settled');
  return true;
end $$;

create function public.visit_stock_on_completion() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.visit_status='completed' and (tg_op='INSERT' or old.visit_status is distinct from 'completed') then
    perform public.try_visit_stock(new.booking_id,'consume');
  end if;
  return new;
end $$;

create function public.visit_stock_on_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare key_id uuid; action_type text; pending text;
begin
  if tg_table_name='bookings' then
    if (old.organization_id,old.location_id,old.service_id) is distinct from (new.organization_id,new.location_id,new.service_id)
      and (old.booking_policy_snapshot ? 'stock_pending' or exists(select from public.visit_material_actual(new.id)))
      then raise exception 'visit_reconcile_before_move'; end if;
    if (old.status='cancelled')=(new.status='cancelled') then return new; end if;
    key_id:=new.id;
    action_type:=case when new.status='cancelled' then 'cancel' else 'resume' end;
  else
    key_id:=case when tg_op='DELETE' then old.booking_id else new.booking_id end;
    action_type:='cancel';
    if tg_op<>'DELETE' and new.visit_status='completed' then action_type:='resume';
    elsif tg_op='INSERT' or old.visit_status<>'completed' then return null; end if;
  end if;
  select booking_policy_snapshot->>'stock_pending' into pending from public.bookings where id=key_id;
  if action_type='cancel' and pending is not null then
    perform public.visit_stock_mark(key_id,'cancel');
  elsif pending is not null then return null; end if;
  if not exists(select from public.inventory_movements where booking_id=key_id and movement_type='service_use') then
    if tg_table_name='bookings' and action_type='resume' then
      if exists(select from public.inventory_audit_log where subject_id=key_id
        and organization_id=new.organization_id and action='visit_stock_cancel') then
        perform public.try_visit_stock(key_id,'consume');
      end if;
    end if;
    return null;
  end if;
  if action_type='resume' then
    if exists(select from public.bookings where id=key_id and status='cancelled') then raise exception 'visit_cancelled'; end if;
    perform public.try_visit_stock(key_id,'resume');
  else
    perform public.apply_visit_materials(key_id,'cancel',gen_random_uuid(),null,null,'Возврат материалов при отмене завершения');
  end if;
  return null;
end $$;

revoke all on function public.visit_stock_plan(uuid),public.visit_stock_mark(uuid,text),
  public.try_visit_stock(uuid,text),public.visit_stock_on_completion(),public.visit_stock_on_change(),
  public.retry_visit_stock(uuid) from public,anon,authenticated,service_role;
grant execute on function public.retry_visit_stock(uuid) to authenticated;

-- A delayed automatic retry must never replace a confirmed manual result.
create function public.visit_stock_guard_manual() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.completion_source='manual' and old.visit_status in ('completed','no_show')
    and new.completion_source='auto' then return null; end if;
  return new;
end $$;
revoke all on function public.visit_stock_guard_manual() from public,anon,authenticated,service_role;
create trigger a00_visit_stock_guard_manual before update on public.booking_outcomes
  for each row execute function public.visit_stock_guard_manual();

create or replace trigger booking_outcomes_sync_inventory after insert or update of visit_status on public.booking_outcomes
  for each row execute function public.visit_stock_on_completion();
create or replace trigger zz_visit_material_outcome after insert or update of visit_status or delete on public.booking_outcomes
  for each row execute function public.visit_stock_on_change();
create or replace trigger zz_visit_material_booking after update of status,service_id,location_id,organization_id on public.bookings
  for each row execute function public.visit_stock_on_change();
