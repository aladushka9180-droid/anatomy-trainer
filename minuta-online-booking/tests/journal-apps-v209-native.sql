\set ON_ERROR_STOP on
begin;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
do $$ declare v jsonb;begin
  v:=public.save_minuta_journal_app_v209('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Синтетическое приложение','https://app.example.test/view',array['journal','booking'],false,0);
  if v is distinct from jsonb_build_object('id','20000000-0000-0000-0000-000000000001','organization_id','10000000-0000-0000-0000-000000000001','revision',1,'recovered',false) then raise exception 'insert receipt invalid: %',v;end if;
  v:=public.save_minuta_journal_app_v209('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Синтетическое приложение','https://app.example.test/view',array['journal','booking'],false,0);
  if v is distinct from jsonb_build_object('id','20000000-0000-0000-0000-000000000001','organization_id','10000000-0000-0000-0000-000000000001','revision',1,'recovered',true) then raise exception 'replay receipt invalid: %',v;end if;
  begin
    perform public.save_minuta_journal_app_v209('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Changed','https://app.example.test/view',array['journal'],false,0);
    raise exception 'stale revision admitted';
  exception when serialization_failure then null;end;
  begin
    perform public.save_minuta_journal_app_v209('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','Bad','https://user:secret@app.example.test/view',array['journal'],false,0);
    raise exception 'userinfo admitted';
  exception when invalid_parameter_value then null;end;
  if jsonb_array_length(public.get_minuta_journal_apps_v209('10000000-0000-0000-0000-000000000001')->'apps')<>1 then raise exception 'owner read failed';end if;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
do $$ begin
  if jsonb_array_length(public.get_minuta_journal_apps_v209('10000000-0000-0000-0000-000000000001')->'apps')<>0 then raise exception 'disabled app exposed';end if;
  begin
    perform public.save_minuta_journal_app_v209('10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','Specialist','https://app.example.test/view',array['journal'],true,1);
    raise exception 'specialist write admitted';
  exception when insufficient_privilege then null;end;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
do $$ begin
  begin
    perform public.get_minuta_journal_apps_v209('10000000-0000-0000-0000-000000000001');
    raise exception 'foreign organization read admitted';
  exception when insufficient_privilege then null;end;
end $$;
reset role;
do $$begin
 if (select count(*) from public.journal_apps_v209)<>1 then raise exception 'unexpected rows';end if;
 if has_table_privilege('authenticated','public.journal_apps_v209','select') then raise exception 'direct table exposure';end if;
end $$;
rollback;
\echo Journal application native scope, CAS, replay and permission checks PASS
