-- Keep all messages, requests and the private-support access rule.
-- UI/operator rollback must not expose private requests through legacy provider RPCs.
begin;
set local lock_timeout='10s';
set local statement_timeout='60s';
do $contract$
declare v record;v_proc pg_proc%rowtype;
begin
 for v in select * from (values ('public.get_minuta_support_capability_v1()','476175b53585607fda1851c341c73aa5'),('public.list_minuta_support_conversations_v1(timestamp with time zone,uuid,integer,text)','eb3c21aa54e4f2316a50397bd2979171'),('public.claim_minuta_support_request_v1(uuid,uuid)','dadf0dccda765de1e69469c29cc51815'),('public.mark_minuta_support_message_read_v1(uuid,bigint)','84379a88a70ab7cf0df471826dd40ce1'),('public.resolve_minuta_support_request_v1(uuid,uuid)','c0e6af87786f9bb731c50a741e8f6a64')) manifest(signature,body_md5) loop
  select * into v_proc from pg_proc where oid=to_regprocedure(v.signature);
  if found and (md5(replace(v_proc.prosrc,E'\r',''))<>v.body_md5 or not v_proc.prosecdef or v_proc.prorettype<>'jsonb'::regtype) then
   raise exception using errcode='55000',message='support_lifecycle_definition_changed',detail=v.signature;
  end if;
 end loop;
end $contract$;
do $privacy_contract$
declare v_proc pg_proc%rowtype;
begin
 select * into v_proc from pg_proc where oid=to_regprocedure('public.minuta_message_provider_can_access_v162(uuid)');
 if not found or md5(replace(v_proc.prosrc,E'\r','')) not in('7a091603bca87418591053b831acd8cd','4ed08d2db3c6807a7554dd570e3c7db1')
    or not v_proc.prosecdef or v_proc.prorettype<>'boolean'::regtype then
  raise exception using errcode='55000',message='support_privacy_definition_changed';
 end if;
end $privacy_contract$;

drop function if exists public.resolve_minuta_support_request_v1(uuid,uuid);
drop function if exists public.mark_minuta_support_message_read_v1(uuid,bigint);
drop function if exists public.claim_minuta_support_request_v1(uuid,uuid);
drop function if exists public.list_minuta_support_conversations_v1(timestamptz,uuid,integer,text);
drop function if exists public.get_minuta_support_capability_v1();
notify pgrst,'reload schema';
commit;
