-- Only for an unused candidate. With live terms or any writes, keep receipts and move guard intact.
begin;
set local lock_timeout='3s';
lock table minuta_hot.offers,minuta_hot.settings,minuta_hot.receipts,minuta_hot.terms,minuta_hot.moving in access exclusive mode;
do $guard$
begin
 if exists(select from minuta_hot.offers) or exists(select from minuta_hot.terms) or exists(select from minuta_hot.settings)
    or exists(select from minuta_hot.receipts) or exists(select from minuta_hot.moving) then
    raise exception 'hot_data_present';
 end if;
end $guard$;
drop trigger minuta_hot_claim on public.bookings;
drop function public.resolve_minuta_hot_window_v1(text,uuid,uuid);
drop function public.lookup_minuta_hot_booking_v1(uuid);
drop function public.get_minuta_hot_windows_v1(text,uuid,uuid,date,date);
drop function public.get_minuta_hot_workspace_v1(uuid,uuid,date,uuid);
drop function public.write_minuta_hot_window_v1(uuid,uuid,jsonb);
drop function public.book_minuta_hot_window_v1(uuid,text,uuid,uuid,date,time,text,text,text,uuid,uuid,integer,integer);
drop function public.quote_minuta_hot_move_v1(uuid,date,time);
drop function public.move_minuta_hot_window_v1(uuid,date,time,uuid,text,uuid,uuid,integer);
drop function public.lookup_minuta_hot_move_v1(uuid,uuid);
drop function minuta_hot.visit_revision(uuid);
drop function minuta_hot.observe_booking();
drop function minuta_hot.apply_price(public.bookings,integer);
drop function minuta_hot.require_slot(uuid,uuid,uuid,date,time,integer,integer);
drop function minuta_hot.describe_offer(minuta_hot.offers);
drop function minuta_hot.paid_period(uuid,uuid,uuid,date);
drop function minuta_hot.catalog(uuid,uuid);
drop function minuta_hot.guard_scope(uuid,uuid,uuid);
drop function minuta_hot.calendar_days(timestamptz);
drop function minuta_hot.digest(jsonb);
drop table minuta_hot.moving,minuta_hot.terms,minuta_hot.receipts,minuta_hot.settings,minuta_hot.offers;
drop schema minuta_hot;
commit;
