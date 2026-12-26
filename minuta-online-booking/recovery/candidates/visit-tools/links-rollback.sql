-- Empty offline rehearsal only.
begin;
set local lock_timeout='2s';
lock table public.visit_links,public.visit_link_requests in access exclusive mode;
do $guard$
begin
  if exists(select from public.visit_links) or exists(select from public.visit_link_requests)
    then raise exception using errcode='55000', message='visit_link_history_present'; end if;
end $guard$;
drop function public.set_minuta_visit_links(uuid,uuid,uuid[],uuid,uuid);
drop function public.get_minuta_visit_links(uuid,uuid);
drop table public.visit_link_requests,public.visit_links;
commit;
