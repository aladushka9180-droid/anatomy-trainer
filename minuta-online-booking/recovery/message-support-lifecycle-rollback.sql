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
do $booking_guard$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.get_minuta_client_message_capability_v162(text,text)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('36a92d3c9fe933dacba42eb03c848768','8a162ff950e14410f12d115fb341dbed')) then
  raise exception using errcode='55000',message='message_booking_definition_changed';
 end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.open_minuta_client_conversation_v162(text,text,uuid)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('146cddb6d4d5b136d0f4a3428eb848b5','b58c6fe3ff52e1d13160325ba56f86ad')) then
  raise exception using errcode='55000',message='message_booking_definition_changed';
 end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.open_minuta_client_support_v162(text,text,uuid,text,jsonb,boolean)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('7c4665373bb90ad6adcdd0398480670b','e5c411d4842e93e4e6d5eec4446992bc')) then
  raise exception using errcode='55000',message='message_booking_definition_changed';
 end if;
end $booking_guard$;

do $legacy_guard$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.claim_minuta_support_request_v162(uuid,uuid)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('1566e07824d6297b4b00d0261c5a59a9','57b26d0ee311280a9773198977786f5f')) then
  raise exception using errcode='55000',message='support_assignment_definition_changed';
 end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.send_minuta_support_message_v162(uuid,uuid,text)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('c4d2c567ce7d2c2ee81830032a6ab2a3','8e60a6951f4077134d76d80d0960dbf8')) then
  raise exception using errcode='55000',message='support_assignment_definition_changed';
 end if;
end $legacy_guard$;

do $client_privacy$
begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.minuta_message_client_can_access_v162(text,uuid)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('d130ad7031202fdbc8d777ed7e5f220b','45634a2cb3ec464209c691fc22163d69')) then
  raise exception using errcode='55000',message='support_client_privacy_definition_changed';
 end if;
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.list_minuta_client_conversations_v162(text,timestamptz,uuid,integer,text)') and prosecdef and md5(replace(prosrc,chr(13),'')) in ('e8c2aae0100053798889f64bc2fa73af','d7954f3650e78e2fd190a40426073c76')) then
  raise exception using errcode='55000',message='support_client_privacy_definition_changed';
 end if;
end $client_privacy$;


drop function if exists public.resolve_minuta_support_request_v1(uuid,uuid);
drop function if exists public.mark_minuta_support_message_read_v1(uuid,bigint);
drop function if exists public.claim_minuta_support_request_v1(uuid,uuid);
drop function if exists public.list_minuta_support_conversations_v1(timestamptz,uuid,integer,text);
drop function if exists public.get_minuta_support_capability_v1();
notify pgrst,'reload schema';
commit;
