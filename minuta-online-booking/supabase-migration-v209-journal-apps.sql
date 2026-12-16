begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Registration only. Migration never enables a remote application.
create table public.journal_apps_v209 (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  title text not null check(char_length(btrim(title)) between 1 and 120),
  app_url text not null check(char_length(app_url) between 10 and 1000),
  origin text not null,
  slots text[] not null check(cardinality(slots) between 1 and 2 and slots <@ array['journal','booking']::text[]),
  enabled boolean not null default false,
  revision integer not null default 1 check(revision>0),
  updated_by uuid not null references auth.users(id) on delete restrict,
  updated_at timestamptz not null default now(),
  unique(id,organization_id)
);
alter table public.journal_apps_v209 enable row level security;
revoke all on public.journal_apps_v209 from public,anon,authenticated,service_role;

create function public.save_minuta_journal_app_v209(
  p_organization uuid,p_app uuid,p_title text,p_url text,p_slots text[],p_enabled boolean,p_revision integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid;v_origin text;v_existing public.journal_apps_v209%rowtype;v_row public.journal_apps_v209%rowtype;
begin
  -- Reuse the integration owner's authorization, including active organization.
  v_actor:=public.require_minuta_integration_owner_v142(p_organization);
  if p_app is null or p_enabled is null or p_revision is null or p_revision<0
     or char_length(btrim(coalesce(p_title,''))) not between 1 and 120
     or p_slots is null or cardinality(p_slots) not between 1 and 2
     or not(p_slots <@ array['journal','booking']::text[]) or array_position(p_slots,null) is not null
     or char_length(coalesce(p_url,''))>1000
     or p_url !~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(/[A-Za-z0-9_./~!$&()*+,;=:@%-]*)?$'
     or p_url ~ '(%0[0-9a-fA-F]|%1[0-9a-fA-F]|%7[fF])' then
    raise exception using errcode='22023',message='invalid_journal_app';
  end if;
  v_origin:=(regexp_match(p_url,'^(https://[^/]+)'))[1];
  perform pg_advisory_xact_lock(hashtextextended(p_app::text,20901));
  select * into v_existing from public.journal_apps_v209 where id=p_app for update;
  if found then
    if v_existing.organization_id<>p_organization then
      raise exception using errcode='42501',message='journal_app_scope_denied';
    end if;
    -- An exact replay after a lost response has no second write or revision.
    if row(v_existing.title,v_existing.app_url,v_existing.slots,v_existing.enabled)
       is not distinct from row(btrim(p_title),p_url,p_slots,p_enabled)
       and v_existing.revision in (p_revision,p_revision+1) then
      return jsonb_build_object('id',p_app,'organization_id',p_organization,'revision',v_existing.revision,'recovered',true);
    end if;
    if v_existing.revision<>p_revision then
      raise exception using errcode='40001',message='journal_app_revision_conflict';
    end if;
    update public.journal_apps_v209 set title=btrim(p_title),app_url=p_url,origin=v_origin,slots=p_slots,
      enabled=p_enabled,revision=revision+1,updated_by=v_actor,updated_at=now() where id=p_app returning * into v_row;
  else
    if p_revision<>0 then raise exception using errcode='40001',message='journal_app_revision_conflict';end if;
    insert into public.journal_apps_v209(id,organization_id,title,app_url,origin,slots,enabled,updated_by)
      values(p_app,p_organization,btrim(p_title),p_url,v_origin,p_slots,p_enabled,v_actor) returning * into v_row;
  end if;
  return jsonb_build_object('id',p_app,'organization_id',p_organization,'revision',v_row.revision,'recovered',false);
end $$;

create function public.get_minuta_journal_apps_v209(p_organization uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_role text;
begin
  select m.role into v_role from public.organization_memberships m
    join public.organizations o on o.id=m.organization_id and o.status='active'
    where m.organization_id=p_organization and m.user_id=auth.uid() and m.active;
  if v_role is null then raise exception using errcode='42501',message='journal_app_membership_required';end if;
  return jsonb_build_object('organization_id',p_organization,'can_manage',v_role in ('owner','admin'),
    'apps',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'title',a.title,'url',a.app_url,'origin',a.origin,
      'slots',a.slots,'enabled',a.enabled,'revision',a.revision) order by a.title,a.id)
      from public.journal_apps_v209 a where a.organization_id=p_organization and (a.enabled or v_role in ('owner','admin'))),'[]'::jsonb));
end $$;
revoke all on function public.save_minuta_journal_app_v209(uuid,uuid,text,text,text[],boolean,integer),
  public.get_minuta_journal_apps_v209(uuid) from public,anon,authenticated,service_role;
grant execute on function public.save_minuta_journal_app_v209(uuid,uuid,text,text,text[],boolean,integer),
  public.get_minuta_journal_apps_v209(uuid) to authenticated;
commit;
