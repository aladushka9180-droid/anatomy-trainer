-- Unnumbered. v164 initial consumption and the v82 unique key remain authoritative.
begin;
set local lock_timeout='3s';
-- Freeze v130 writers across catalog validation and marker backfill.
select pg_advisory_xact_lock(13000);
lock table public.organization_inventory_transfer_settings,public.inventory_movements,
  public.inventory_cost_allocations,public.inventory_movement_cost_snapshots,public.inventory_cost_layers
  in share row exclusive mode;
do $preflight$
begin
  if to_regclass('public.inventory_service_use_once_idx') is null or
     not exists(select from pg_trigger where tgrelid='public.booking_outcomes'::regclass
       and tgname='booking_outcomes_sync_inventory' and tgfoid='public.sync_minuta_inventory_on_outcome()'::regprocedure and tgenabled='O') or
     not exists(select from pg_trigger where tgrelid='public.inventory_movements'::regclass
       and tgname='inventory_movement_cost_v130' and tgfoid='public.record_minuta_inventory_cost_v130()'::regprocedure and tgenabled='O') or
     exists(select from pg_proc where pronamespace='public'::regnamespace and proname in
       ('correct_visit_materials','visit_material_state','visit_material_actual','apply_visit_materials','sync_visit_materials','restore_visit_layers'))
  then raise exception 'visit_material_schema_mismatch'; end if;
end $preflight$;
alter table public.inventory_movements add column visit_origin bigint references public.inventory_movements(id),
  add constraint visit_material_origin_shape check(visit_origin is null or
    (movement_type='inventory' and booking_id is not null and quantity_delta<>0));
create index visit_material_origin_idx on public.inventory_movements(visit_origin,id) where visit_origin is not null;
create table public.visit_material_returns(
  movement_id bigint not null references public.inventory_movements(id),
  allocation_id bigint not null references public.inventory_cost_allocations(id),
  quantity numeric(14,3) not null check(quantity>0),
  primary key(allocation_id,movement_id)
);
create table public.visit_material_events(
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings(id),
  request_id uuid not null unique, actor_id uuid, kind text not null check(kind in ('edit','cancel','resume')),
  target jsonb not null, reason text not null, created_at timestamptz not null default clock_timestamp()
);
create index visit_material_event_idx on public.visit_material_events(booking_id,id desc);
alter table public.visit_material_events enable row level security;
alter table public.visit_material_returns enable row level security;
revoke all on public.visit_material_events,public.visit_material_returns from public,anon,authenticated,service_role;
revoke all on sequence public.visit_material_events_id_seq from public,anon,authenticated,service_role;
create trigger visit_material_events_immutable before update or delete on public.visit_material_events
for each row execute function public.protect_minuta_inventory_ledger();
create trigger visit_material_returns_immutable before update or delete on public.visit_material_returns
for each row execute function public.protect_minuta_inventory_ledger();

-- Never infer ordering from now(): a waiting transaction may predate the writer.
-- Only installations still outside FIFO can certify historical unpriced rows.
-- Already initialized organizations require independent evidence for missing snapshots.
do $history$
begin
  if exists(
    select from public.inventory_movements m
    left join public.organization_inventory_transfer_settings f on f.organization_id=m.organization_id
    left join public.inventory_movement_cost_snapshots s on s.movement_id=m.id and s.organization_id=m.organization_id
    left join lateral (
      select sum(a.quantity) qty, bool_and(a.unit_cost_kopecks is not null) complete,
        round(sum(a.cost_amount_kopecks)) amount,
        bool_or(l.id is null or a.organization_id<>m.organization_id or l.unit_cost_kopecks is distinct from a.unit_cost_kopecks
        or a.cost_amount_kopecks is distinct from round(a.quantity*a.unit_cost_kopecks,6)) invalid
      from public.inventory_cost_allocations a left join public.inventory_cost_layers l
        on l.id=a.cost_layer_id and l.organization_id=m.organization_id and l.inventory_item_id=m.inventory_item_id
          and l.warehouse_id=m.warehouse_id
      where a.movement_id=m.id
    ) c on true
    where m.movement_type='service_use' and (m.booking_id is null or m.quantity_delta>=0
      or (f.initialized_at is not null and (not isfinite(f.initialized_at) or s.movement_id is null
        or s.quantity_costed<>-m.quantity_delta or c.qty is distinct from -m.quantity_delta or c.invalid
        or s.cost_complete is distinct from c.complete
        or s.total_cost_kopecks is distinct from (case when c.complete then c.amount end)))
      or (f.initialized_at is null and (s.movement_id is not null or c.qty is not null
        or exists(select from public.inventory_cost_layers l where l.organization_id=m.organization_id)
        or exists(select from public.inventory_movement_cost_snapshots z where z.organization_id=m.organization_id))))
  ) or exists(
    select from public.inventory_cost_layers l
    join (select cost_layer_id,sum(quantity) used from public.inventory_cost_allocations group by cost_layer_id) c
      on c.cost_layer_id=l.id
    where l.original_quantity-l.remaining_quantity<>c.used
      and exists(select from public.inventory_cost_allocations a join public.inventory_movements m on m.id=a.movement_id
        where a.cost_layer_id=l.id and m.movement_type='service_use')
  ) then raise exception 'visit_material_history_unverified'; end if;
end $history$;
create table public.visit_material_before_fifo(
  movement_id bigint primary key references public.inventory_movements(id)
);
alter table public.visit_material_before_fifo enable row level security;
revoke all on public.visit_material_before_fifo from public,anon,authenticated,service_role;
create trigger visit_material_before_fifo_immutable before update or delete on public.visit_material_before_fifo
for each row execute function public.protect_minuta_inventory_ledger();
insert into public.visit_material_before_fifo
  select m.id from public.inventory_movements m where m.movement_type='service_use'
    and not exists(select from public.organization_inventory_transfer_settings f
      where f.organization_id=m.organization_id and f.initialized_at is not null);

-- Called by v130 only when costing is initialized. Restore the original layers,
-- newest allocation first, so that partial corrections retain the FIFO prefix.
create function public.restore_visit_layers(p public.inventory_movements)
returns void language plpgsql security definer set search_path='' as $$
declare a record; rest numeric:=p.quantity_delta; qty numeric; total numeric:=0; known boolean:=true;
  cutoff timestamptz; legacy numeric:=0; mvt record;
begin
  select initialized_at into strict cutoff from public.organization_inventory_transfer_settings
    where organization_id=p.organization_id;
  if cutoff is null or not isfinite(cutoff) or cutoff>clock_timestamp() then raise exception 'visit_allocation_missing'; end if;
  -- Account for every prior movement before touching a layer. A legacy issue
  -- cannot make up for a missing allocation on a later, costed correction.
  for mvt in
    select m.id,m.quantity_delta,s.movement_id,s.quantity_costed,
      exists(select from public.visit_material_before_fifo f where f.movement_id=m.id) pre_fifo,
      (select coalesce(sum(c.quantity),0) from public.inventory_cost_allocations c
        where c.movement_id=m.id and c.organization_id=m.organization_id) allocated,
      (select coalesce(sum(t.quantity),0) from public.visit_material_returns t where t.movement_id=m.id) restored,
      (select coalesce(sum(l.original_quantity),0) from public.inventory_cost_layers l
        where l.source_movement_id=m.id and l.organization_id=m.organization_id and l.inventory_item_id=m.inventory_item_id
          and l.warehouse_id=m.warehouse_id and l.unit_cost_kopecks is null and l.transferred_from_layer_id is null) unpriced
    from public.inventory_movements m left join public.inventory_movement_cost_snapshots s
      on s.movement_id=m.id and s.organization_id=m.organization_id
    where (m.id=p.visit_origin or m.visit_origin=p.visit_origin) and m.id<>p.id
      and m.organization_id=p.organization_id and m.booking_id=p.booking_id
      and m.inventory_item_id=p.inventory_item_id and m.warehouse_id=p.warehouse_id
    order by m.id
  loop
    if mvt.movement_id is null then
      if not mvt.pre_fifo
        or mvt.allocated<>0 or mvt.restored<>0 or mvt.unpriced<>0 then raise exception 'visit_allocation_missing'; end if;
      legacy:=legacy-mvt.quantity_delta;
    elsif mvt.pre_fifo or mvt.quantity_costed<>abs(mvt.quantity_delta) then raise exception 'visit_allocation_missing';
    elsif mvt.quantity_delta<0 then
      if mvt.allocated<>-mvt.quantity_delta then raise exception 'visit_allocation_missing'; end if;
    else
      if mvt.restored+mvt.unpriced<>mvt.quantity_delta then raise exception 'visit_allocation_missing'; end if;
      legacy:=legacy-mvt.unpriced;
    end if;
    if legacy<0 then raise exception 'visit_allocation_missing'; end if;
  end loop;
  for a in
    select c.id,c.movement_id,c.cost_layer_id,c.unit_cost_kopecks,c.quantity,
      coalesce((select sum(t.quantity) from public.visit_material_returns t where t.allocation_id=c.id),0) returned
    from public.inventory_movements m join public.inventory_cost_allocations c on c.movement_id=m.id
    where (m.id=p.visit_origin or m.visit_origin=p.visit_origin) and m.quantity_delta<0
      and m.organization_id=p.organization_id and m.booking_id=p.booking_id
      and m.inventory_item_id=p.inventory_item_id and m.warehouse_id=p.warehouse_id
    order by m.id desc,c.id desc
  loop
    exit when rest=0;
    qty:=least(rest,a.quantity-a.returned);
    if qty<=0 then continue; end if;
    update public.inventory_cost_layers set remaining_quantity=remaining_quantity+qty
      where id=a.cost_layer_id and organization_id=p.organization_id and inventory_item_id=p.inventory_item_id
      and warehouse_id=p.warehouse_id and unit_cost_kopecks is not distinct from a.unit_cost_kopecks;
    if not found then raise exception 'visit_layer_mismatch'; end if;
    insert into public.visit_material_returns values(p.id,a.id,qty);
    if a.unit_cost_kopecks is null then known:=false;
    else
      -- Round the cumulative amount per source movement, not each partial return.
      -- This preserves the last kopeck when several corrections undo one issue.
      -- v130 assigns to numeric(24,6) after each layer. Aggregate returns
      -- per allocation before rounding, even if a layer was returned in parts.
      total:=total+(select round(sum(round(x.unit_cost_kopecks*x.units,6)))-
        round(sum(round(x.unit_cost_kopecks*(x.units-case when x.id=a.id then qty else 0 end),6)))
        from (select c.id,c.unit_cost_kopecks,sum(t.quantity) units
          from public.visit_material_returns t join public.inventory_cost_allocations c on c.id=t.allocation_id
          where c.movement_id=a.movement_id group by c.id,c.unit_cost_kopecks) x);
    end if;
    rest:=rest-qty;
  end loop;
  if rest>legacy then raise exception 'visit_allocation_missing'; end if;
  if rest>0 then
    -- Only the verified pre-FIFO remainder receives a new, unpriced layer.
    -- Tie it to this inventory movement, never to a fabricated receipt.
    insert into public.inventory_cost_layers(organization_id,warehouse_id,inventory_item_id,source_key,
      source_movement_id,original_quantity,remaining_quantity,unit_cost_kopecks,created_at)
      values(p.organization_id,p.warehouse_id,p.inventory_item_id,'movement-v130:'||p.id::text,
        p.id,rest,rest,null,p.created_at);
    known:=false;
  end if;
  insert into public.inventory_movement_cost_snapshots(movement_id,organization_id,quantity_costed,total_cost_kopecks,cost_complete)
    values(p.id,p.organization_id,p.quantity_delta,case when known then round(total)::bigint end,known);
end $$;

create function public.visit_material_actual(p_booking uuid)
returns table(origin bigint,item uuid,warehouse uuid,norm numeric,actual numeric)
language sql stable security definer set search_path='' as $$
  select m.id,m.inventory_item_id,m.warehouse_id,-m.quantity_delta,
    -m.quantity_delta-coalesce((select sum(c.quantity_delta) from public.inventory_movements c where c.visit_origin=m.id),0)
  from public.inventory_movements m where m.booking_id=p_booking and m.movement_type='service_use'
$$;

create function public.visit_material_state(p_booking uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.bookings%rowtype; items jsonb; last_event bigint; completed boolean; enabled boolean; snapshot jsonb;
begin
  select * into b from public.bookings where id=p_booking;
  perform public.get_minuta_inventory_role(b.organization_id);
  select max(id) into last_event from public.visit_material_events where booking_id=p_booking;
  completed:=b.status<>'cancelled' and exists(select from public.booking_outcomes where booking_id=p_booking and visit_status='completed');
  select s.enabled and s.auto_deduct_completed_visits into enabled from public.organization_inventory_settings s where s.organization_id=b.organization_id;
  snapshot:=b.booking_policy_snapshot->'repeat_materials';
  with actual as (select * from public.visit_material_actual(p_booking)), material as (
    select item,norm,actual,origin from actual
    union all
    select inventory_item_id,quantity,null,null from public.inventory_service_usage
      where organization_id=b.organization_id and service_id=b.service_id and not exists(select from actual)
      and jsonb_typeof(snapshot) is distinct from 'array'
    union all
    select x.inventory_item_id,x.quantity,null,null from jsonb_to_recordset(case when jsonb_typeof(snapshot)='array' then snapshot else '[]' end)
      x(inventory_item_id uuid,quantity numeric) where not exists(select from actual)
  )
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'name',i.name,'unit',i.unit,'norm',m.norm,'actual',m.actual,
    'origin',m.origin::text) order by i.id),'[]') into items from material m
    join public.inventory_items i on i.id=m.item and i.organization_id=b.organization_id;
  return jsonb_build_object('booking',p_booking,'organization',b.organization_id,'items',items,'version',coalesce(last_event,0)::text,
    'auto',coalesce(enabled,false),'snapshot',coalesce(jsonb_typeof(snapshot)='array',false),'editable',completed and exists(select from public.visit_material_actual(p_booking)),
    'history',coalesce((select jsonb_agg(jsonb_build_object('id',m.id::text,'item',m.inventory_item_id,'delta',m.quantity_delta,
       'reason',m.reason,'actor',m.actor_id,'time',m.created_at) order by m.id desc)
       from public.inventory_movements m where m.booking_id=p_booking and (movement_type='service_use' or visit_origin is not null)),'[]'));
end $$;

create function public.apply_visit_materials(p_booking uuid,p_kind text,p_request uuid,p_version text,p_target jsonb,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare b public.bookings%rowtype; last_row public.visit_material_events%rowtype; prev public.visit_material_events%rowtype;
  r record; desired numeric; delta numeric; after_qty numeric; n int; done boolean; changed boolean:=false;
begin
  if p_kind='edit' then
    perform public.get_minuta_inventory_role((select organization_id from public.bookings where id=p_booking));
  end if;
  select * into strict b from public.bookings where id=p_booking for update;
  perform pg_advisory_xact_lock_shared(13000);
  perform pg_advisory_xact_lock(hashtextextended(b.organization_id::text,13001));
  perform pg_advisory_xact_lock(hashtextextended(p_booking::text,8202));
  select * into last_row from public.visit_material_events where booking_id=p_booking order by id desc limit 1;
  select count(*) into n from public.visit_material_actual(p_booking);
  done:=b.status<>'cancelled' and exists(select from public.booking_outcomes where booking_id=p_booking and visit_status='completed');
  if p_kind='edit' then
    perform public.get_minuta_inventory_role(b.organization_id);
    select * into prev from public.visit_material_events where request_id=p_request;
    if found then
      if prev.booking_id=p_booking and prev.actor_id=auth.uid() and prev.kind='edit' and prev.target=p_target and prev.reason=p_reason then return; end if;
      raise exception 'visit_request_conflict';
    end if;
    if not done or n=0 or p_request is null or p_version is distinct from coalesce(last_row.id,0)::text
      then raise exception 'visit_materials_changed'; end if;
    if p_target is null or jsonb_typeof(p_target)<>'object' or length(btrim(coalesce(p_reason,''))) not between 2 and 350
      then raise exception 'visit_invalid_input'; end if;
    if (select count(*) from jsonb_object_keys(p_target))<>n then raise exception 'visit_invalid_items'; end if;
  elsif p_kind='cancel' then
    if n=0 or done or last_row.kind='cancel' then return; end if;
    select jsonb_object_agg(item,actual) into p_target from public.visit_material_actual(p_booking);
  elsif p_kind='resume' then
    if not done or last_row.kind is distinct from 'cancel' then return; end if;
    if not exists(select from public.organization_inventory_settings where organization_id=b.organization_id and enabled and auto_deduct_completed_visits)
      then raise exception 'visit_reactivation_requires_inventory'; end if;
    p_target:=last_row.target;
  else raise exception 'visit_invalid_action'; end if;
  for r in select * from public.visit_material_actual(p_booking) order by item loop
    if jsonb_typeof(p_target->r.item::text) is distinct from 'number' then raise exception 'visit_invalid_items'; end if;
    desired:=case when p_kind='cancel' then 0 else (p_target->>r.item::text)::numeric end;
    if desired<0 or desired>99999999999.999 or desired<>round(desired,3) then raise exception 'visit_invalid_quantity'; end if;
    delta:=r.actual-desired;
    if delta=0 then continue; end if;
    changed:=true;
    if not exists(select from public.inventory_warehouses where id=r.warehouse and organization_id=b.organization_id
      and location_id=b.location_id and (active or delta>0) for share) then raise exception 'visit_warehouse_changed'; end if;
    if delta<0 and (not exists(select from public.inventory_items where id=r.item and organization_id=b.organization_id and active for share)
      or not exists(select from public.organization_inventory_settings where organization_id=b.organization_id and enabled))
      then raise exception 'visit_material_unavailable'; end if;
    perform pg_advisory_xact_lock(hashtextextended(r.warehouse::text||':'||r.item::text,8201));
    select quantity+delta into strict after_qty from public.inventory_stock_balances
      where organization_id=b.organization_id and warehouse_id=r.warehouse and inventory_item_id=r.item for update;
    if after_qty<0 then raise exception using errcode='55000',message='insufficient_inventory_stock_for_completed_visit'; end if;
    update public.inventory_stock_balances set quantity=after_qty,updated_at=now()
      where organization_id=b.organization_id and warehouse_id=r.warehouse and inventory_item_id=r.item;
    insert into public.inventory_movements(organization_id,warehouse_id,inventory_item_id,booking_id,movement_type,
      quantity_delta,quantity_after,request_id,reason,actor_id,visit_origin)
      values(b.organization_id,r.warehouse,r.item,p_booking,'inventory',delta,after_qty,gen_random_uuid(),p_reason,auth.uid(),r.origin);
  end loop;
  if not changed and p_kind='edit' then raise exception 'visit_no_changes'; end if;
  insert into public.visit_material_events(booking_id,request_id,actor_id,kind,target,reason)
    values(p_booking,p_request,auth.uid(),p_kind,p_target,p_reason);
  perform public.write_minuta_inventory_audit(b.organization_id,'visit_material_'||p_kind,p_booking,jsonb_build_object('request',p_request));
end $$;

create function public.correct_visit_materials(p_booking uuid,p_request uuid,p_version text,p_target jsonb,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public.apply_visit_materials(p_booking,'edit',p_request,p_version,p_target,p_reason);
  return public.visit_material_state(p_booking);
end $$;

create function public.sync_visit_materials()
returns trigger language plpgsql security definer set search_path='' as $$
declare key_id uuid; action_type text;
begin
  if tg_table_name='bookings' then
    if (old.organization_id is distinct from new.organization_id or old.location_id is distinct from new.location_id
      or old.service_id is distinct from new.service_id) and exists(select from public.visit_material_actual(new.id))
      then raise exception 'visit_reconcile_before_move'; end if;
    if (old.status='cancelled')=(new.status='cancelled') then return new; end if;
    key_id:=new.id;
    action_type:=case when new.status='cancelled' then 'cancel' else 'resume' end;
  else
    key_id:=case when tg_op='DELETE' then old.booking_id else new.booking_id end;
    action_type:='cancel';
    if tg_op<>'DELETE' and new.visit_status='completed' then key_id:=new.booking_id; action_type:='resume';
    elsif tg_op='INSERT' or old.visit_status<>'completed' then return null; end if;
  end if;
  if not exists(select from public.inventory_movements where booking_id=key_id and movement_type='service_use') then return null; end if;
  if action_type='resume' and exists(select from public.bookings where id=key_id and status='cancelled') then
    raise exception 'visit_cancelled'; end if;
  perform public.apply_visit_materials(key_id,action_type,gen_random_uuid(),null,null,
    case action_type when 'cancel' then 'Возврат материалов при отмене завершения' else 'Повторное завершение визита' end);
  return null;
end $$;

revoke all on function public.restore_visit_layers(public.inventory_movements), public.visit_material_actual(uuid),
  public.apply_visit_materials(uuid,text,uuid,text,jsonb,text), public.sync_visit_materials(),
  public.visit_material_state(uuid),public.correct_visit_materials(uuid,uuid,text,jsonb,text)
  from public,anon,authenticated,service_role;
grant execute on function public.visit_material_state(uuid),public.correct_visit_materials(uuid,uuid,text,jsonb,text) to authenticated;
create trigger zz_visit_material_outcome after insert or update of visit_status or delete on public.booking_outcomes
for each row execute function public.sync_visit_materials();
create trigger zz_visit_material_booking after update of status,service_id,location_id,organization_id on public.bookings
for each row execute function public.sync_visit_materials();
-- Preserve ACL and reject any definition drift.
do $patch$
declare f regprocedure; ddl text; body text;
begin
  f:='public.record_minuta_inventory_cost_v130()'::regprocedure;
  select replace(pg_get_functiondef(oid),chr(13),''),replace(prosrc,chr(13),'') into strict ddl,body from pg_proc where oid=f and prosecdef;
  if md5(body)<>'30e68872ed0addf4630c1a6ed20082af' then raise exception 'unexpected definition %',f; end if;
  ddl:=replace(ddl,$a$  ),false) then return new; end if;$a$,$b$  ),false) then
    if new.movement_type='service_use' or new.visit_origin is not null then
      insert into public.visit_material_before_fifo(movement_id) values(new.id);
    end if;
    return new;
  end if;$b$);
  execute replace(ddl,$a$  if new.quantity_delta>0 then$a$,$b$  if new.visit_origin is not null and new.quantity_delta>0 then
    perform public.restore_visit_layers(new);
    return new;
  end if;
  if new.quantity_delta>0 then$b$);
  if (select md5(prosrc) from pg_proc where oid=f)<>'789cbf6ff41a4e3c02ba1d6a0b48eac2' then raise exception 'unexpected result %',f; end if;
  f:='public.minuta_provider_repeat_visit_payload_v164(uuid,uuid)'::regprocedure;
  select replace(pg_get_functiondef(oid),chr(13),''),replace(prosrc,chr(13),'') into strict ddl,body from pg_proc where oid=f and prosecdef;
  if md5(body)<>'d8b64816e5437d1bdee1ff718bd421a8' then raise exception 'unexpected definition %',f; end if;
  execute replace(ddl,$a$      select item.id inventory_item_id,item.name,item.unit,abs(sum(movement.quantity_delta)) quantity
      from public.inventory_movements movement
      join public.inventory_items item on item.id=movement.inventory_item_id and item.organization_id=v_booking.organization_id
      where movement.booking_id=p_booking and movement.movement_type='service_use' and movement.quantity_delta<0
      group by item.id,item.name,item.unit$a$,$b$      select item.id inventory_item_id,item.name,item.unit,m.actual quantity
      from public.visit_material_actual(p_booking) m
      join public.inventory_items item on item.id=m.item and item.organization_id=v_booking.organization_id
      where m.actual>0$b$);
  if (select md5(prosrc) from pg_proc where oid=f)<>'f9fc2852bd8c829742d7ece1f2367384' then raise exception 'unexpected result %',f; end if;
end $patch$;
commit;
