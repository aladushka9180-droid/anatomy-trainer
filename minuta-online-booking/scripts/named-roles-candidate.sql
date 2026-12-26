-- Unnumbered candidate. No membership mutations. Immutable presets; assignment is explicit.
begin;
set local lock_timeout='3s';
create table public.minuta_named_roles (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  id uuid not null default gen_random_uuid(),
  name text not null check(name=btrim(name) and length(name) between 2 and 60 and name !~ '[[:cntrl:]]'),
  deny_team_booking boolean not null,
  deny_report boolean not null,
  primary key(organization_id,id),
  check(deny_team_booking or deny_report)
);
create unique index minuta_named_role_name on public.minuta_named_roles(organization_id,lower(name));
create table public.minuta_named_assignments (
  organization_id uuid not null, member_id uuid not null, preset_id uuid not null,
  primary key(organization_id,member_id),
  foreign key(organization_id,preset_id) references public.minuta_named_roles(organization_id,id)
);
-- Do not block the existing membership deletion flow. A removed assignment
-- remains restrictive on rejoining until the owner explicitly clears it.
create table public.minuta_named_role_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  actor uuid not null, member_id uuid, previous_id uuid, next_id uuid,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.minuta_named_roles enable row level security;
alter table public.minuta_named_assignments enable row level security;
alter table public.minuta_named_role_events enable row level security;
revoke all on public.minuta_named_roles,public.minuta_named_assignments,public.minuta_named_role_events from public,anon,authenticated,service_role;
revoke all on sequence public.minuta_named_role_events_id_seq from public,anon,authenticated,service_role;

create function public.minuta_named_guard(p_org uuid,p_cap text)
returns void language plpgsql stable security definer set search_path='' as $$
begin
  if p_cap is null or p_cap not in ('report','team') or exists(
    select 1 from public.minuta_named_assignments a
    join public.minuta_named_roles r on r.organization_id=a.organization_id and r.id=a.preset_id
    join public.organization_memberships m on m.organization_id=a.organization_id and m.user_id=a.member_id
    where a.organization_id=p_org and a.member_id=auth.uid() and m.role<>'owner'
      and case p_cap when 'team' then r.deny_team_booking else r.deny_report end
  ) then raise exception using errcode='42501',message='named_role_denied'; end if;
end $$;
revoke all on function public.minuta_named_guard(uuid,text) from public,anon,authenticated,service_role;

create function public.minuta_named_workspace(p_org uuid,p_before bigint default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not exists(select from public.organization_memberships m join public.organizations o on o.id=m.organization_id
    where o.id=p_org and o.status='active' and m.user_id=auth.uid() and m.active and m.role='owner')
    then raise exception using errcode='42501',message='owner_required'; end if;
  select jsonb_build_object(
    'organization_id',p_org,
    'presets',coalesce((select jsonb_agg(to_jsonb(r) order by r.name) from public.minuta_named_roles r where r.organization_id=p_org),'[]'),
    'members',coalesce((select jsonb_agg(jsonb_build_object(
      'id',m.user_id,'role',m.role,'active',m.active,'preset',a.preset_id,
      'team',m.active and (m.role='owner' or (m.role='admin' and not coalesce(r.deny_team_booking,false))),
      'reports',case when not m.active then 'none' when m.role='owner' then 'full'
        when r.deny_report then 'none' when m.role='admin' then 'team' when m.role='specialist' then 'own' else 'none' end,
      'files',m.active and m.role='owner'
    ) order by m.user_id)
    from public.organization_memberships m left join public.minuta_named_assignments a
      on m.organization_id=a.organization_id and m.user_id=a.member_id
    left join public.minuta_named_roles r on r.organization_id=a.organization_id and r.id=a.preset_id
    where m.organization_id=p_org),'[]'),
    'events',coalesce((select jsonb_agg(to_jsonb(e)||jsonb_build_object('id',e.id::text) order by e.id desc)
      from (select * from public.minuta_named_role_events where organization_id=p_org
        and (p_before is null or id<p_before) order by id desc limit 30) e),'[]')
  ) into result;
  return result;
end $$;

create function public.minuta_named_change(p_org uuid,p_action text,p_name text,p_deny_team boolean,
  p_deny_report boolean,p_member uuid,p_preset uuid,p_expected uuid,p_base text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor_id uuid:=auth.uid(); old_id uuid; new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('named:'||p_org::text,0));
  perform 1 from public.organization_memberships m join public.organizations o on o.id=m.organization_id
    where o.id=p_org and o.status='active' and m.user_id=actor_id and m.active and m.role='owner' for share of m,o;
  if not found then raise exception using errcode='42501',message='owner_required'; end if;
  if p_action='create' and p_member is null and p_preset is null and p_expected is null and p_base is null then
    insert into public.minuta_named_roles(organization_id,name,deny_team_booking,deny_report)
      values(p_org,btrim(p_name),p_deny_team,p_deny_report) returning id into new_id;
  elsif p_action='assign' and p_name is null and p_deny_team is null and p_deny_report is null then
    perform 1 from public.organization_memberships m where m.organization_id=p_org and m.user_id=p_member
      and m.active and m.role=p_base and m.role in ('admin','specialist') for share;
    if not found then raise exception using errcode='42501',message='member_unavailable'; end if;
    select preset_id into old_id from public.minuta_named_assignments where organization_id=p_org and member_id=p_member;
    if old_id is distinct from p_expected then raise exception using errcode='40001',message='assignment_changed'; end if;
    new_id:=p_preset;
    if new_id is not distinct from old_id then return public.minuta_named_workspace(p_org); end if;
    if new_id is null then
      delete from public.minuta_named_assignments where organization_id=p_org and member_id=p_member;
    else
      insert into public.minuta_named_assignments values(p_org,p_member,new_id)
        on conflict(organization_id,member_id) do update set preset_id=excluded.preset_id;
    end if;
  else raise exception using errcode='22023',message='invalid_named_change'; end if;
  insert into public.minuta_named_role_events(organization_id,actor,member_id,previous_id,next_id)
    values(p_org,actor_id,p_member,old_id,new_id);
  return public.minuta_named_workspace(p_org);
end $$;
revoke all on function public.minuta_named_change(uuid,text,text,boolean,boolean,uuid,uuid,uuid,text),
  public.minuta_named_workspace(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.minuta_named_change(uuid,text,text,boolean,boolean,uuid,uuid,uuid,text),
  public.minuta_named_workspace(uuid,bigint) to authenticated;
-- Guard only known entry points. Preserve OIDs, argument defaults, ACLs and original checks.
do $patch$
declare rec record; target regprocedure; body text; ddl text; hook text;
begin
  for rec in select * from (values
    ('create_minuta_team_booking_v102','uuid,uuid,uuid,uuid,date,time without time zone,text,text','f52ae242bc88a8d301c94b35749d4035','be07b6e734d4edb035bd1a69ada663b1','team'),
    ('get_minuta_report_export_bookings','uuid,date,date,uuid,uuid,text,integer,integer','681e1c7638507f314f5931283a338719','e1f00bb34daa2802011237ef301a1c53','report'),
    ('get_minuta_report_export_imported_history','uuid,date,date,uuid,uuid,text,integer,integer','453c0dace435fd7a470fb75d3ef4b7b7','cf24b8dfb149fcaece3e49f64f5504ce','report'),
    ('record_minuta_report_file','uuid,uuid,date,date,uuid,uuid,text,text,text,text,uuid','1ad0cf7e9492e0c689b97140a04bafc3','65d39c12486b86ea138639a3bce63dee','report'),
    ('list_minuta_report_files','uuid,bigint','8362560ce1ad409a578d1a1967af4154','25854544246a20731f82f2d9ef24d95d','report')
  ) x(name,args,original,guarded,cap) loop
    target:=('public.'||rec.name||'('||rec.args||')')::regprocedure;
    if (select count(*) from pg_proc where pronamespace='public'::regnamespace and proname=rec.name)<>1
      then raise exception 'unexpected overload %',rec.name; end if;
    select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into strict body,ddl
      from pg_proc where oid=target and prosecdef and proargnames[1]='p_organization';
    if md5(body)<>rec.original then raise exception 'unexpected definition %',rec.name; end if;
    hook:=format('  perform public.minuta_named_guard(p_organization,%L);',rec.cap);
    execute replace(ddl,chr(10)||'begin'||chr(10),chr(10)||'begin'||chr(10)||hook||chr(10));
    if (select md5(prosrc) from pg_proc where oid=target)<>rec.guarded then raise exception 'invalid patch %',rec.name; end if;
  end loop;
end $patch$;
commit;
