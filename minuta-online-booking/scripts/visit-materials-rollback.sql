-- Refuse rollback after any correction or lifecycle event.
begin;
set local lock_timeout='3s';
select pg_advisory_xact_lock(13000);
lock table public.inventory_movements,public.visit_material_events,public.visit_material_returns in access exclusive mode;
do $$ begin
  if exists(select from public.visit_material_before_fifo f join public.inventory_movements m on m.id=f.movement_id
    join public.organization_inventory_transfer_settings s on s.organization_id=m.organization_id where s.initialized_at is not null)
    or exists(select from public.visit_material_events) or exists(select from public.visit_material_returns)
    or exists(select from public.inventory_movements where visit_origin is not null)
    then raise exception 'visit_material_history_exists'; end if;
end $$;
-- Preserve ACL and reject any definition drift.
do $patch$
declare f regprocedure; ddl text; body text;
begin
  f:='public.record_minuta_inventory_cost_v130()'::regprocedure;
  select replace(pg_get_functiondef(oid),chr(13),''),replace(prosrc,chr(13),'') into strict ddl,body from pg_proc where oid=f and prosecdef;
  if md5(body)<>'789cbf6ff41a4e3c02ba1d6a0b48eac2' then raise exception 'unexpected definition %',f; end if;
  ddl:=replace(ddl,$a$  ),false) then
    if new.movement_type='service_use' or new.visit_origin is not null then
      insert into public.visit_material_before_fifo(movement_id) values(new.id);
    end if;
    return new;
  end if;$a$,$b$  ),false) then return new; end if;$b$);
  execute replace(ddl,$a$  if new.visit_origin is not null and new.quantity_delta>0 then
    perform public.restore_visit_layers(new);
    return new;
  end if;
  if new.quantity_delta>0 then$a$,$b$  if new.quantity_delta>0 then$b$);
  if (select md5(prosrc) from pg_proc where oid=f)<>'30e68872ed0addf4630c1a6ed20082af' then raise exception 'unexpected result %',f; end if;
  f:='public.minuta_provider_repeat_visit_payload_v164(uuid,uuid)'::regprocedure;
  select replace(pg_get_functiondef(oid),chr(13),''),replace(prosrc,chr(13),'') into strict ddl,body from pg_proc where oid=f and prosecdef;
  if md5(body)<>'f9fc2852bd8c829742d7ece1f2367384' then raise exception 'unexpected definition %',f; end if;
  execute replace(ddl,$a$      select item.id inventory_item_id,item.name,item.unit,m.actual quantity
      from public.visit_material_actual(p_booking) m
      join public.inventory_items item on item.id=m.item and item.organization_id=v_booking.organization_id
      where m.actual>0$a$,$b$      select item.id inventory_item_id,item.name,item.unit,abs(sum(movement.quantity_delta)) quantity
      from public.inventory_movements movement
      join public.inventory_items item on item.id=movement.inventory_item_id and item.organization_id=v_booking.organization_id
      where movement.booking_id=p_booking and movement.movement_type='service_use' and movement.quantity_delta<0
      group by item.id,item.name,item.unit$b$);
  if (select md5(prosrc) from pg_proc where oid=f)<>'d8b64816e5437d1bdee1ff718bd421a8' then raise exception 'unexpected result %',f; end if;
end $patch$;
drop trigger zz_visit_material_outcome on public.booking_outcomes;
drop trigger zz_visit_material_booking on public.bookings;
drop function public.sync_visit_materials(),public.correct_visit_materials(uuid,uuid,text,jsonb,text),
  public.apply_visit_materials(uuid,text,uuid,text,jsonb,text),public.visit_material_state(uuid),
  public.visit_material_actual(uuid),public.restore_visit_layers(public.inventory_movements);
drop table public.visit_material_before_fifo,public.visit_material_returns,public.visit_material_events;
alter table public.inventory_movements drop column visit_origin;
commit;
