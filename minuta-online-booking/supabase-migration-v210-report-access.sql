-- v210. Use the reviewed deployment procedure after a fresh isolated restore and empty rollback.
-- All rows use v110 retention and its existing owner-controlled access log.
begin;
set local lock_timeout = '2s';
set local statement_timeout = '30s';

do $guard$
begin
  if not exists (
    select 1 from pg_catalog.pg_class c
    where c.oid='public.minuta_personal_data_access_log'::regclass and c.relrowsecurity
  ) or exists (
    select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('record_minuta_report_file','list_minuta_report_files')
  ) or exists (
    select 1 from public.minuta_personal_data_access_log where subject_type='booking_report_file'
  ) or to_regprocedure('public.get_minuta_report_export_bookings(uuid,date,date,uuid,uuid,text,integer,integer)') is null
    or to_regprocedure('public.get_minuta_report_export_imported_history(uuid,date,date,uuid,uuid,text,integer,integer)') is null
  then raise exception 'report_access_schema_mismatch'; end if;
end
$guard$;

-- Keep file requests out of the v110 administrative summary, including its 20-row window.
do $compat$
declare
  target regprocedure:='public.get_minuta_data_governance_workspace_v110(uuid)'::regprocedure;
  definition text;
begin
  if (select encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') from pg_proc where oid=target)
     is distinct from '0f88d6ca3c2249c3fc6036775be0e70bace8ccca0d8d24e88fad26a6eefb7182' then raise exception 'unexpected_v110_workspace'; end if;
  definition:=pg_get_functiondef(target);
  execute replace(definition,$old$from public.minuta_personal_data_access_log where organization_id=p_organization order by$old$,$new$from public.minuta_personal_data_access_log where organization_id=p_organization and subject_type<>'booking_report_file' order by$new$);
  if (select encode(sha256(convert_to(replace(prosrc,E'\r\n',E'\n'),'UTF8')),'hex') from pg_proc where oid=target)
     is distinct from 'c2732674ac8ad61829613567b2dc271c1173b9397bb45064daa7a30bd696f447' then raise exception 'v110_summary_guard_failed'; end if;
end
$compat$;

create unique index minuta_report_file_request_key
  on public.minuta_personal_data_access_log(organization_id,subject_id)
  where subject_type='booking_report_file';

create function public.record_minuta_report_file(
  p_organization uuid, p_request uuid, p_start date, p_end date,
  p_performer uuid, p_location uuid, p_segment text,
  p_phone_mode text, p_format text, p_result text, p_attempt uuid
) returns jsonb language plpgsql security definer set search_path='' as $fn$
declare
  actor uuid := auth.uid();
  attempt_hash text := encode(sha256(convert_to(p_attempt::text,'UTF8')),'hex');
  actor_role text;
  filters jsonb;
  entry public.minuta_personal_data_access_log%rowtype;
  t timestamptz;
begin
  if actor is null or p_organization is null then
    raise exception using errcode='42501',message='access_denied';
  end if;
  if p_request is null or p_start is null or p_end is null or not isfinite(p_start)
    or not isfinite(p_end) or p_end<p_start or p_end-p_start>3660
    or p_phone_mode is null or p_phone_mode not in ('none','masked','full')
    or p_format is null or p_format not in ('csv','xlsx','pdf')
    or (p_format='pdf' and p_phone_mode<>'none')
    or p_segment is null or p_segment not in ('all','new','returning')
    or p_attempt is null or p_attempt=p_request
    or p_result is null or p_result not in ('requested','prepared','failed')
  then raise exception using errcode='22023',message='invalid_report_file'; end if;

  -- Serialize calls for the same actor, including tabs with distinct request IDs.
  -- Recheck the membership after waiting. A receipt is never an export permission.
  perform pg_advisory_xact_lock(hashtextextended('booking-report:'||p_organization::text||':'||actor::text,0));
  select m.role into actor_role
    from public.organization_memberships m join public.organizations o on o.id=m.organization_id
    where m.organization_id=p_organization and m.user_id=actor and m.active and o.status='active';
  if actor_role='specialist' and p_performer is null then p_performer:=actor; end if;
  if actor_role is null or actor_role not in ('owner','admin','specialist')
    or (p_phone_mode='full' and actor_role<>'owner')
    or (actor_role='specialist' and p_performer is distinct from actor)
    or (p_location is not null and not exists (
      select 1 from public.locations where id=p_location and organization_id=p_organization and active))
    or (p_performer is not null and not exists (
      select 1 from public.organization_memberships where user_id=p_performer and organization_id=p_organization)
      and not exists (select 1 from public.bookings where organization_id=p_organization and performer_id=p_performer)
      and not exists (
        select 1 from public.booking_outcomes outcome
          join public.bookings booking on booking.id=outcome.booking_id
        where booking.organization_id=p_organization and outcome.visit_status='completed'
          and outcome.completed_performer_id=p_performer)
      and not exists (select 1 from public.organization_imported_booking_history where organization_id=p_organization and performer_id=p_performer))
  then raise exception using errcode='42501',message='access_denied'; end if;
  filters:=jsonb_build_object('start',p_start,'end',p_end,'performer',p_performer,'location',p_location,
    'segment',p_segment,'phone_mode',p_phone_mode,'format',p_format);
  t:=clock_timestamp();
  select * into entry from public.minuta_personal_data_access_log
    where organization_id=p_organization and subject_type='booking_report_file' and subject_id=p_request::text
    for update;
  if found then
    if entry.actor_user_id is distinct from actor or entry.action<>'export'
      or entry.details->'filters' is distinct from filters
    then raise exception using errcode='22023',message='request_conflict'; end if;
    if p_result<>'requested' and (entry.details->>'attempt_hash') is distinct from attempt_hash then
      raise exception using errcode='55006',message='request_owned_by_another_attempt';
    end if;
    if entry.details->>'result'='requested' and entry.created_at <= t-interval '15 minutes' then
      raise exception using errcode='55000',message='request_expired';
    end if;
    if p_result<>'requested' and (entry.details->>'result') is distinct from p_result then
      if (entry.details->>'result') is distinct from 'requested' then
        raise exception using errcode='22023',message='final_result_conflict';
      end if;
      update public.minuta_personal_data_access_log
        set details=details||jsonb_build_object('result',p_result,'finished_at',t)
        where id=entry.id returning * into entry;
    end if;
  else
    if p_result<>'requested' then
      raise exception using errcode='22023',message='unknown_request';
    end if;
    if exists (
      select 1 from public.minuta_personal_data_access_log
      where organization_id=p_organization and actor_user_id=actor
        and subject_type='booking_report_file' and created_at>t-interval '15 minutes'
        and details->>'result'='requested' and details->'filters'=filters
    ) then raise exception using errcode='55006',message='report_already_pending'; end if;
    insert into public.minuta_personal_data_access_log
      (organization_id,actor_user_id,action,subject_type,subject_id,details,created_at)
      values(p_organization,actor,'export','booking_report_file',p_request::text,
        jsonb_build_object('filters',filters,'result','requested','attempt_hash',attempt_hash),t)
      returning * into entry;
  end if;
  return jsonb_build_object('organization_id',p_organization,'actor_id',actor,'request_id',p_request,
    'owns_request',coalesce(entry.details->>'attempt_hash'=attempt_hash,false),
    'can_deliver',coalesce(p_result='prepared' and entry.details->>'attempt_hash'=attempt_hash,false),
    'id',entry.id::text,'result',entry.details->>'result','filters',entry.details->'filters');
end
$fn$;

create function public.list_minuta_report_files(p_organization uuid, p_before bigint default null)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare
  actor uuid:=auth.uid();
  result jsonb;
begin
  if actor is null or not exists (
    select 1 from public.organization_memberships m join public.organizations o on o.id=m.organization_id
    where o.id=p_organization and m.user_id=actor and m.role='owner' and m.active and o.status='active'
  ) then raise exception using errcode='42501',message='access_denied'; end if;
  select coalesce(jsonb_agg(item order by ordinal desc),'[]'::jsonb) into result from (
    select a.id ordinal,jsonb_build_object(
      'id',a.id::text,'created_at',a.created_at,'actor',a.actor_user_id,
      'author',case when m.user_id is not null then p.display_name end,
      'report','visits','filters',a.details->'filters','finished_at',a.details->'finished_at',
      'result',case when a.details->>'result'='requested' and a.created_at<=now()-interval '15 minutes'
         then 'unconfirmed' else a.details->>'result' end) item
    from public.minuta_personal_data_access_log a
    left join public.organization_memberships m on m.organization_id=a.organization_id and m.user_id=a.actor_user_id and m.active
    left join public.performer_profiles p on p.id=m.user_id
    where a.organization_id=p_organization and a.subject_type='booking_report_file' and a.action='export'
      and (p_before is null or a.id<p_before)
    order by a.id desc limit 21
  ) page;
  return jsonb_build_object('organization_id',p_organization,'items',result);
end
$fn$;

revoke all on function public.record_minuta_report_file(uuid,uuid,date,date,uuid,uuid,text,text,text,text,uuid),
  public.list_minuta_report_files(uuid,bigint) from public,anon,authenticated,service_role;
grant execute on function public.record_minuta_report_file(uuid,uuid,date,date,uuid,uuid,text,text,text,text,uuid),
  public.list_minuta_report_files(uuid,bigint) to authenticated;
commit;
