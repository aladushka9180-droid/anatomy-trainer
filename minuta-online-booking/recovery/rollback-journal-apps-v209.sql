begin;
set local lock_timeout='5s';
do $$ begin
  if exists(select 1 from public.journal_apps_v209) then
    raise exception using errcode='55000',message='journal_app_data_retention_hold';
  end if;
end $$;
drop function public.save_minuta_journal_app_v209(uuid,uuid,text,text,text[],boolean,integer);
drop function public.get_minuta_journal_apps_v209(uuid);
drop table public.journal_apps_v209;
commit;
