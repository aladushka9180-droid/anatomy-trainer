with tables as (
 select c.relname, pg_get_userbyid(c.relowner) owner,c.relrowsecurity rls,c.relforcerowsecurity forced,c.relacl::text acl,
 has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE') or has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE') exposed
 from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and c.relname ~ '^(message_|conversation_).*_v162$'
), funcs as (
 select p.oid::regprocedure::text signature, pg_get_userbyid(p.proowner) owner,p.prosecdef definer,p.proconfig config,p.proacl::text acl,
 md5(replace(p.prosrc,chr(13),'')) body,has_function_privilege('anon',p.oid,'EXECUTE') anon,has_function_privilege('authenticated',p.oid,'EXECUTE') authenticated
 from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in
 ('get_minuta_client_message_capability_v162','open_minuta_client_conversation_v162','open_minuta_client_support_v162','minuta_message_provider_can_access_v162','minuta_message_client_can_access_v162','list_minuta_client_conversations_v162','claim_minuta_support_request_v162','send_minuta_support_message_v162','get_minuta_support_capability_v1','list_minuta_support_conversations_v1','claim_minuta_support_request_v1','mark_minuta_support_message_read_v1','resolve_minuta_support_request_v1','set_minuta_support_agent_v162')
)
select jsonb_build_object(
 'tables',(select jsonb_agg(to_jsonb(t) order by relname) from tables t),
 'functions',(select jsonb_agg(to_jsonb(f) order by signature) from funcs f),
 'tables_protected',(select count(*)=13 and bool_and(rls and forced and not exposed) from tables),
 'active_agents',(select count(*) from public.message_support_agents_v162 where active),
 'support_enabled',(select count(*) from public.message_center_settings_v162 where support_enabled),
 'client_enabled',(select count(*) from public.message_center_settings_v162 where client_chat_enabled)
) as report;
