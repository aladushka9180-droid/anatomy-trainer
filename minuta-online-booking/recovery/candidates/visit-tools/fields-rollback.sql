-- Offline clone only, before enrollment of any real values.
begin;
set local lock_timeout = '2s';
lock table public.visit_field_requests,public.visit_field_values,public.visit_field_definitions in access exclusive mode;
do $guard$
begin
  if exists(select from public.visit_field_requests) or exists(select from public.visit_field_values)
    or exists(select from public.visit_field_definitions) then
    raise exception using errcode='55000',message='visit_field_history_present';
  end if;
end $guard$;
drop function public.save_minuta_visit_fields(uuid,uuid,integer,jsonb,uuid);
drop function public.get_minuta_visit_fields(uuid,uuid);
drop table public.visit_field_requests,public.visit_field_values,public.visit_field_definitions;
commit;
