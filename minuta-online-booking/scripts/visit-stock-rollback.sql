-- Restore original handlers without removing audit, visit or financial data.
lock table public.bookings,public.booking_outcomes in share row exclusive mode;
do $$
begin
  if exists(select from public.bookings where booking_policy_snapshot ? 'stock_pending')
     then raise exception 'visit_stock_resolve_pending_before_rollback'; end if;
end $$;
create or replace trigger booking_outcomes_sync_inventory after insert or update of visit_status on public.booking_outcomes
  for each row execute function public.sync_minuta_inventory_on_outcome();
create or replace trigger zz_visit_material_outcome after insert or update of visit_status or delete on public.booking_outcomes
  for each row execute function public.sync_visit_materials();
create or replace trigger zz_visit_material_booking after update of status,service_id,location_id,organization_id on public.bookings
  for each row execute function public.sync_visit_materials();
drop trigger a00_visit_stock_guard_manual on public.booking_outcomes;
drop function public.visit_stock_guard_manual(),public.visit_stock_on_completion(),public.visit_stock_on_change(),
  public.retry_visit_stock(uuid),public.try_visit_stock(uuid,text),public.visit_stock_mark(uuid,text),public.visit_stock_plan(uuid);
