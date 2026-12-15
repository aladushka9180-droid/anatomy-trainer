\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create table public.organizations(id uuid primary key,status text not null);
create table public.organization_memberships(organization_id uuid references public.organizations,user_id uuid references auth.users,role text,active boolean);
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000003');
insert into organizations values('10000000-0000-0000-0000-000000000001','active'),('10000000-0000-0000-0000-000000000002','active');
insert into organization_memberships values
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000001','owner',true),
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','specialist',true),
 ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003','owner',true);
