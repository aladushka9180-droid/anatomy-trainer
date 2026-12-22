-- SOURCE candidate only: not applied to production automatically.
-- Verified developer link, trusted event collection and a private report for journal apps (v209).
-- updated_by of the application never grants the report: only an explicit assignment by an
-- organization owner/admin does. Opening the slot or loading the iframe records nothing.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- 1. Verified developer-to-app link. Assigned explicitly by an organization owner/admin
-- (v142 guard) and pinned to the application origin at the moment of approval:
-- after the application moves to another origin the link stops granting access until
-- the owner confirms it again.
create table if not exists public.minuta_journal_app_developers_v234 (
  app_id uuid not null,
  organization_id uuid not null,
  developer uuid not null references auth.users(id) on delete cascade,
  origin text not null,
  assigned_by uuid not null references auth.users(id) on delete restrict,
  assigned_at timestamptz not null default now(),
  primary key (app_id, developer),
  foreign key (app_id, organization_id) references public.journal_apps_v209(id, organization_id) on delete cascade
);
alter table public.minuta_journal_app_developers_v234 enable row level security;
revoke all on public.minuta_journal_app_developers_v234 from public,anon,authenticated,service_role;

-- 2. Append-only event journal. install exists only from the application lifecycle
-- (a transition into enabled), use/error only from the trusted server report.
-- The journal is never readable by clients directly.
create table if not exists public.minuta_journal_app_events_v234 (
  app_id uuid not null references public.journal_apps_v209(id) on delete cascade,
  event_id uuid not null,
  kind text not null check (kind in ('install','use','error')),
  day date not null,
  source text not null check (source in ('lifecycle','trusted_report')),
  recorded_at timestamptz not null default now(),
  primary key (app_id, event_id),
  check ((kind = 'install') = (source = 'lifecycle'))
);
alter table public.minuta_journal_app_events_v234 enable row level security;
revoke all on public.minuta_journal_app_events_v234 from public,anon,authenticated,service_role;

-- 3. Installation lifecycle: one install event per transition into enabled.
-- Enabling, disabling and rendering the app list never produce use or error events.
create or replace function public.journal_app_install_lifecycle_v234()
returns trigger language plpgsql set search_path='' as $$
begin
  if not new.enabled then return null; end if;
  if tg_op='INSERT' then
    insert into public.minuta_journal_app_events_v234(app_id,event_id,kind,day,source)
      values(new.id,gen_random_uuid(),'install',current_date,'lifecycle');
  elsif not old.enabled then
    insert into public.minuta_journal_app_events_v234(app_id,event_id,kind,day,source)
      values(new.id,gen_random_uuid(),'install',current_date,'lifecycle');
  end if;
  return null;
end $$;
drop trigger if exists minuta_journal_app_install_lifecycle_v234 on public.journal_apps_v209;
create trigger minuta_journal_app_install_lifecycle_v234
after insert or update of enabled on public.journal_apps_v209
for each row execute function public.journal_app_install_lifecycle_v234();

-- 4. Trusted source of use/error events: backend only (service_role), never a client.
-- A repeated event_id is ignored; the same event_id with another kind is a conflict.
create or replace function public.record_minuta_journal_app_event_v234(
  p_app uuid,p_event uuid,p_kind text,p_day date default null
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_day date:=coalesce(p_day,current_date); v_existing public.minuta_journal_app_events_v234%rowtype; v_new boolean;
begin
  if p_app is null or p_event is null or p_kind is null or p_kind not in ('use','error') then
    raise exception using errcode='22023',message='invalid_journal_event';
  end if;
  if not exists(select 1 from public.journal_apps_v209 a where a.id=p_app) then
    raise exception using errcode='22023',message='invalid_journal_app';
  end if;
  insert into public.minuta_journal_app_events_v234(app_id,event_id,kind,day,source)
    values(p_app,p_event,p_kind,v_day,'trusted_report')
  on conflict(app_id,event_id) do nothing;
  v_new:=found;
  if not v_new then
    select * into v_existing from public.minuta_journal_app_events_v234 where app_id=p_app and event_id=p_event;
    if v_existing.kind<>p_kind then
      raise exception using errcode='23505',message='journal_event_conflict';
    end if;
    return jsonb_build_object('ok',true,'app_id',p_app,'event_id',p_event,'kind',v_existing.kind,'day',v_existing.day,'recorded',false);
  end if;
  return jsonb_build_object('ok',true,'app_id',p_app,'event_id',p_event,'kind',p_kind,'day',v_day,'recorded',true);
end $$;

-- 4a. Trusted producer entry point for the backend Edge Function journal-app-events.
-- service_role carries no end-user JWT, so the authenticated user checked by the
-- function is passed explicitly. An event is accepted only for an enabled application
-- and for an active member of its active organization; the day is always the server
-- date. A client can never call this function directly.
create or replace function public.record_minuta_journal_app_provider_event_v234(
  p_actor uuid,p_app uuid,p_event uuid,p_kind text
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_app public.journal_apps_v209%rowtype;
begin
  if p_actor is null or p_app is null or p_event is null or p_kind is null or p_kind not in ('use','error') then
    raise exception using errcode='22023',message='invalid_journal_event';
  end if;
  select * into v_app from public.journal_apps_v209 a where a.id=p_app;
  if not found or not v_app.enabled then
    raise exception using errcode='42501',message='app_event_denied';
  end if;
  if not exists(
    select 1 from public.organization_memberships m
    join public.organizations o on o.id=m.organization_id and o.status='active'
    where m.organization_id=v_app.organization_id and m.user_id=p_actor and m.active
  ) then
    raise exception using errcode='42501',message='app_event_denied';
  end if;
  return public.record_minuta_journal_app_event_v234(p_app,p_event,p_kind,null);
end $$;

-- 5. Assignment and revocation by an organization owner/admin (v142 guard).
-- Re-assigning an existing developer refreshes the origin pin after an application move.
create or replace function public.assign_minuta_journal_app_developer_v234(
  p_organization uuid,p_app uuid,p_developer uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_actor uuid; v_app public.journal_apps_v209%rowtype;
begin
  v_actor:=public.require_minuta_integration_owner_v142(p_organization);
  if p_app is null or p_developer is null then
    raise exception using errcode='22023',message='invalid_journal_developer';
  end if;
  select * into v_app from public.journal_apps_v209 a where a.id=p_app;
  if not found or v_app.organization_id<>p_organization then
    raise exception using errcode='42501',message='journal_app_scope_denied';
  end if;
  if not exists(select 1 from auth.users u where u.id=p_developer) then
    raise exception using errcode='22023',message='invalid_journal_developer';
  end if;
  insert into public.minuta_journal_app_developers_v234(app_id,organization_id,developer,origin,assigned_by,assigned_at)
    values(p_app,p_organization,p_developer,v_app.origin,v_actor,now())
  on conflict(app_id,developer) do update set origin=excluded.origin,assigned_by=excluded.assigned_by,assigned_at=excluded.assigned_at;
  return jsonb_build_object('ok',true,'app_id',p_app,'organization_id',p_organization,'developer',p_developer,'origin',v_app.origin);
end $$;

create or replace function public.revoke_minuta_journal_app_developer_v234(
  p_organization uuid,p_app uuid,p_developer uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_actor uuid; v_app public.journal_apps_v209%rowtype;
begin
  v_actor:=public.require_minuta_integration_owner_v142(p_organization);
  if p_app is null or p_developer is null then
    raise exception using errcode='22023',message='invalid_journal_developer';
  end if;
  select * into v_app from public.journal_apps_v209 a where a.id=p_app;
  if not found or v_app.organization_id<>p_organization then
    raise exception using errcode='42501',message='journal_app_scope_denied';
  end if;
  delete from public.minuta_journal_app_developers_v234 d
    where d.app_id=p_app and d.organization_id=p_organization and d.developer=p_developer;
  return jsonb_build_object('ok',true,'app_id',p_app,'developer',p_developer,'removed',found);
end $$;

-- 6. Private report for the verified developer only: counts over an inclusive day range.
create or replace function public.get_minuta_journal_app_stats_v234(
  p_app uuid,p_first_day date,p_last_day date
) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  v_actor uuid:=auth.uid(); v_app public.journal_apps_v209%rowtype;
  v_link public.minuta_journal_app_developers_v234%rowtype;
  v_installs integer; v_uses integer; v_errors integer;
begin
  if v_actor is null then raise exception using errcode='42501',message='authentication_required'; end if;
  if p_first_day is null or p_last_day is null or p_last_day<p_first_day then
    raise exception using errcode='22023',message='invalid_period';
  end if;
  select * into v_app from public.journal_apps_v209 a where a.id=p_app;
  if not found then raise exception using errcode='42501',message='app_access_denied'; end if;
  select * into v_link from public.minuta_journal_app_developers_v234 d where d.app_id=p_app and d.developer=v_actor;
  if not found or v_link.organization_id<>v_app.organization_id or v_link.origin<>v_app.origin then
    raise exception using errcode='42501',message='app_access_denied';
  end if;
  select count(*) filter(where e.kind='install')::integer,
         count(*) filter(where e.kind='use')::integer,
         count(*) filter(where e.kind='error')::integer
    into v_installs,v_uses,v_errors
    from public.minuta_journal_app_events_v234 e
   where e.app_id=p_app and e.day between p_first_day and p_last_day;
  return jsonb_build_object('app_id',p_app,'organization_id',v_app.organization_id,
    'first_day',p_first_day,'last_day',p_last_day,'installs',v_installs,'uses',v_uses,'errors',v_errors);
end $$;

-- 7. Owner/admin view of the verified developer links of one application (v142 guard).
-- origin_matches tells the owner whether the link still matches the current app origin.
create or replace function public.list_minuta_journal_app_developers_v234(
  p_organization uuid,p_app uuid
) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid; v_app public.journal_apps_v209%rowtype; v_developers jsonb;
begin
  v_actor:=public.require_minuta_integration_owner_v142(p_organization);
  if p_app is null then
    raise exception using errcode='22023',message='invalid_journal_developer';
  end if;
  select * into v_app from public.journal_apps_v209 a where a.id=p_app;
  if not found or v_app.organization_id<>p_organization then
    raise exception using errcode='42501',message='journal_app_scope_denied';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'developer',d.developer,'origin',d.origin,'origin_matches',d.origin=v_app.origin,'assigned_at',d.assigned_at
    ) order by d.assigned_at,d.developer),'[]'::jsonb)
    into v_developers
    from public.minuta_journal_app_developers_v234 d
   where d.app_id=p_app and d.organization_id=p_organization;
  return jsonb_build_object('app_id',p_app,'organization_id',p_organization,'origin',v_app.origin,'developers',v_developers);
end $$;

-- 8. Developer's own list of linked applications: only explicit assignments of the caller.
-- A moved origin is reported with origin_matches=false so the developer can ask the owner
-- to confirm the link again; the report itself stays denied until then.
create or replace function public.get_minuta_journal_app_developer_reports_v234()
returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_apps jsonb;
begin
  if v_actor is null then raise exception using errcode='42501',message='authentication_required'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'app_id',a.id,'organization_id',a.organization_id,'title',a.title,'origin',a.origin,
      'link_origin',d.origin,'origin_matches',d.origin=a.origin
    ) order by a.title,a.id),'[]'::jsonb)
    into v_apps
    from public.minuta_journal_app_developers_v234 d
    join public.journal_apps_v209 a on a.id=d.app_id and a.organization_id=d.organization_id
   where d.developer=v_actor;
  return jsonb_build_object('apps',v_apps);
end $$;

revoke all on function public.journal_app_install_lifecycle_v234(),
  public.record_minuta_journal_app_event_v234(uuid,uuid,text,date),
  public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text),
  public.assign_minuta_journal_app_developer_v234(uuid,uuid,uuid),
  public.revoke_minuta_journal_app_developer_v234(uuid,uuid,uuid),
  public.get_minuta_journal_app_stats_v234(uuid,date,date),
  public.list_minuta_journal_app_developers_v234(uuid,uuid),
  public.get_minuta_journal_app_developer_reports_v234()
  from public,anon,authenticated,service_role;
grant execute on function public.assign_minuta_journal_app_developer_v234(uuid,uuid,uuid),
  public.revoke_minuta_journal_app_developer_v234(uuid,uuid,uuid),
  public.get_minuta_journal_app_stats_v234(uuid,date,date),
  public.list_minuta_journal_app_developers_v234(uuid,uuid),
  public.get_minuta_journal_app_developer_reports_v234() to authenticated;
grant execute on function public.record_minuta_journal_app_event_v234(uuid,uuid,text,date) to service_role;
grant execute on function public.record_minuta_journal_app_provider_event_v234(uuid,uuid,uuid,text) to service_role;
commit;
