\set ON_ERROR_STOP on
do $$begin if current_database()<>'telegram_acl_synthetic' or inet_server_addr()<>'127.0.0.1' then raise exception 'isolated database required';end if;end$$;
set plpgsql.check_asserts=on;
create role service_role bypassrls;
create role anon;
create role authenticated;
create table public.client_telegram_subscriptions(id integer primary key);
create table public.telegram_notification_log(id integer primary key);
alter table public.client_telegram_subscriptions enable row level security;
alter table public.telegram_notification_log enable row level security;
\ir forward.sql
\ir verify.sql
\ir forward.sql
set role service_role;
insert into public.client_telegram_subscriptions values(1);
update public.client_telegram_subscriptions set id=2 where id=1;
select count(*) from public.telegram_notification_log;
reset role;
do $$begin
 assert not has_table_privilege('service_role','public.telegram_notification_log','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER');
 assert not has_table_privilege('service_role','public.client_telegram_subscriptions','DELETE,TRUNCATE,REFERENCES,TRIGGER');
end$$;
\ir rollback.sql
do $$begin
 assert to_regclass('public.minuta_telegram_grant_install_state') is null;
 assert not has_table_privilege('service_role','public.client_telegram_subscriptions','SELECT,INSERT,UPDATE');
 assert not has_table_privilege('service_role','public.telegram_notification_log','SELECT');
end$$;
grant select on public.client_telegram_subscriptions to service_role;
grant select on public.telegram_notification_log to service_role;
\ir forward.sql
\ir rollback.sql
do $$begin
 assert has_table_privilege('service_role','public.client_telegram_subscriptions','SELECT');
 assert not has_table_privilege('service_role','public.client_telegram_subscriptions','INSERT,UPDATE');
 assert has_table_privilege('service_role','public.telegram_notification_log','SELECT');
end$$;
grant insert,update on public.client_telegram_subscriptions to service_role;
create temp table original as select oid,relacl from pg_class where relname in ('client_telegram_subscriptions','telegram_notification_log');
\ir forward.sql
\ir rollback.sql
do $$begin
 assert not exists(select from original o join pg_class c using(oid) where o.relacl is distinct from c.relacl);
end$$;
\echo Telegram ACL PASS
