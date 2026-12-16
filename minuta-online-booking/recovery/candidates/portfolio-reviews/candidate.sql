-- Offline candidate only. No changes to the client product or existing publication defaults.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
do $guard$
begin
  if not exists(select from pg_class where oid='public.booking_reviews'::regclass and relrowsecurity)
    or exists(select from pg_proc where pronamespace='public'::regnamespace and proname in
      ('minuta_review_guard','get_minuta_portfolio_reviews','moderate_minuta_portfolio_review','get_minuta_review_widget'))
    or not exists(select from pg_proc where oid='public.get_provider_booking_reviews()'::regprocedure
      and prosecdef and encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')
      ='344e07477a6f904f4b3143af1c9b71d764d94786bdca72ede5011dab664d5339')
    then raise exception 'unexpected_review_schema'; end if;
end
$guard$;

alter table public.booking_reviews
  add column portfolio_removed boolean not null default false,
  add column widget_approved boolean not null default false,
  add column widget_context bytea,
  add column moderation_revision bigint not null default 0,
  add constraint minuta_review_publication_state check
    ((not portfolio_removed or not published) and (not widget_approved or published)
      and widget_approved = (widget_context is not null));

create table public.minuta_review_actions(
  id bigint generated always as identity primary key,
  organization_id uuid not null, review_id uuid not null, actor_id uuid not null,
  operation text not null check(operation in ('show','hide','approve','withdraw','remove','restore')),
  revision bigint not null, occurred_at timestamptz not null default clock_timestamp(),
  unique(review_id,revision)
);
alter table public.minuta_review_actions enable row level security;
revoke all on public.minuta_review_actions from public,anon,authenticated,service_role;
revoke all on sequence public.minuta_review_actions_id_seq from public,anon,authenticated,service_role;

-- v155 revisions and legacy v61 visibility writes must not silently re-approve changed text.
create function public.minuta_review_guard() returns trigger
language plpgsql set search_path='' as $$
begin
  if old.portfolio_removed and new.portfolio_removed then
    raise exception using errcode='42501',message='review_archived';
  end if;
  if not new.published or row(new.review_text,new.rating,new.service_id,new.performer_id,new.booking_id,new.client_account_id)
    is distinct from row(old.review_text,old.rating,old.service_id,old.performer_id,old.booking_id,old.client_account_id)
    then new.widget_approved:=false; end if;
  if not new.widget_approved then new.widget_context:=null; end if;
  new.moderation_revision:=old.moderation_revision+1;
  return new;
end $$;
revoke all on function public.minuta_review_guard() from public,anon,authenticated,service_role;
create trigger minuta_review_guard before update on public.booking_reviews
  for each row execute function public.minuta_review_guard();

-- Keep the existing personal portfolio signature. Older shells must not list removed items.
do $legacy$
declare target regprocedure:='public.get_provider_booking_reviews()'::regprocedure;
begin
  execute replace(pg_get_functiondef(target),'and review.performer_id = auth.uid()',
    'and review.performer_id = auth.uid() and not review.portfolio_removed');
  if position('and not review.portfolio_removed' in (select prosrc from pg_proc where oid=target))=0
    then raise exception 'legacy_patch_failed'; end if;
end
$legacy$;

create function public.get_minuta_portfolio_reviews(p_organization uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare actor uuid:=auth.uid(); member_role text; slug text; enabled boolean; bookable boolean; items jsonb;
begin
  select m.role,o.public_slug,o.public_booking_enabled,m.is_bookable into member_role,slug,enabled,bookable
    from public.organizations o join public.organization_memberships m on m.organization_id=o.id
    where m.user_id=actor and m.active and o.id=p_organization and o.status='active';
  if actor is null or member_role is null or member_role not in ('owner','admin','specialist') then
    raise exception using errcode='42501',message='review_access_denied';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'review_id',r.id,'client_name',b.client_name,'rating',r.rating,'review_text',r.review_text,
    'created_at',r.created_at,'published',r.published,'removed',r.portfolio_removed,
    'service_id',s.id,'service_name',s.name,'revision',r.moderation_revision::text,
    'approved',r.widget_approved,'eligible',coalesce(enabled and s.active and b.status<>'cancelled'
      and bo.visit_status='completed' and bookable and s.performer_id=actor and b.service_id=s.id
      and (not r.widget_approved or r.widget_context=sha256(convert_to(b.organization_id::text||s.name,'UTF8')))
      and (r.review_text||' '||s.name) !~* '(@|https?://|www\.|([0-9][^[:alpha:]]*){7})',false),
    'history',coalesce((select jsonb_agg(jsonb_build_object('action',h.operation,'at',h.occurred_at)
      order by h.revision desc) from public.minuta_review_actions h
      where h.organization_id=p_organization and h.review_id=r.id and h.actor_id=actor),'[]'::jsonb)
  ) order by r.created_at desc,r.id desc),'[]'::jsonb) into items
    from public.booking_reviews r join public.bookings b on b.id=r.booking_id
    join public.services s on s.id=r.service_id
    left join public.booking_outcomes bo on bo.booking_id=b.id
    where r.performer_id=actor and b.organization_id=p_organization and b.performer_id=actor
      and (member_role='owner' or not r.portfolio_removed);
  return jsonb_build_object('organization_id',p_organization,'actor_id',actor,'role',member_role,
    'slug',slug,'enabled',enabled,'items',items);
end $$;

create function public.moderate_minuta_portfolio_review(
  p_organization uuid,p_review uuid,p_revision bigint,p_action text,p_service_name text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); member_role text; bookable boolean; r public.booking_reviews%rowtype;
begin
  if actor is null or p_action is null or p_action not in ('show','hide','approve','withdraw','remove','restore')
    then raise exception using errcode='42501',message='review_access_denied'; end if;
  select m.role,m.is_bookable into member_role,bookable from public.organization_memberships m
    join public.organizations o on o.id=m.organization_id
    where m.user_id=actor and m.active and o.id=p_organization and o.status='active' for share of m,o;
  if member_role is null or member_role not in ('owner','admin','specialist')
    or (p_action in ('remove','restore') and member_role<>'owner')
    then raise exception using errcode='42501',message='review_access_denied'; end if;
  select v.* into r from public.booking_reviews v join public.bookings b on b.id=v.booking_id
    where v.id=p_review and v.performer_id=actor and b.performer_id=actor and b.organization_id=p_organization
    for update of v for share of b;
  if not found then raise exception using errcode='42501',message='review_access_denied'; end if;
  if r.moderation_revision is distinct from p_revision or r.portfolio_removed<>(p_action='restore')
    or (p_action='show' and r.published) or (p_action='hide' and not r.published)
    or (p_action='withdraw' and not r.widget_approved)
    or (p_action='approve' and (not r.published or r.widget_approved))
    then raise exception using errcode='22023',message='review_changed'; end if;
  if p_action in ('approve','show') and not exists(
    select from public.bookings b join public.booking_outcomes bo on bo.booking_id=b.id
      join public.services s on s.id=r.service_id join public.organizations o on o.id=b.organization_id
    where b.id=r.booking_id and b.organization_id=p_organization and b.status<>'cancelled'
      and bo.visit_status='completed' and (p_action='show' or
        (o.public_booking_enabled and bookable and s.active and b.service_id=s.id and s.performer_id=actor
          and s.name=p_service_name
          and (r.review_text||' '||s.name) !~* '(@|https?://|www\.|([0-9][^[:alpha:]]*){7})'))
    for share of s,bo)
    then raise exception using errcode='22023',message='review_not_eligible'; end if;
  update public.booking_reviews set portfolio_removed=(p_action='remove'),
    published=case when p_action='show' then true when p_action in ('remove','restore','hide') then false else published end,
    widget_approved=(p_action='approve'),
    widget_context=case when p_action='approve' then sha256(convert_to(p_organization::text||p_service_name,'UTF8')) end
    where id=p_review returning * into r;
  insert into public.minuta_review_actions(organization_id,review_id,actor_id,operation,revision)
    values(p_organization,p_review,actor,p_action,r.moderation_revision);
  return jsonb_build_object('organization_id',p_organization,'actor_id',actor,'review_id',p_review,
    'revision',r.moderation_revision::text,'action',p_action);
end $$;

-- Only the public slug is accepted. No author, booking, phone, identifier, or private metadata.
create function public.get_minuta_review_widget(p_slug text) returns table(
  rating integer, review_text text, service_name text, created_at timestamptz
) language sql stable security definer set search_path='' as $$
  select r.rating::integer,r.review_text::text,s.name::text,r.created_at
    from public.organizations o
    join public.bookings b on b.organization_id=o.id
    join public.booking_reviews r on r.booking_id=b.id and r.performer_id=b.performer_id
    join public.booking_outcomes bo on bo.booking_id=b.id
    join public.services s on s.id=r.service_id and s.id=b.service_id and s.performer_id=r.performer_id
    join public.organization_memberships m on m.organization_id=o.id and m.user_id=r.performer_id and m.active and m.is_bookable
    where o.public_slug=p_slug and o.status='active' and o.public_booking_enabled
      and s.active and r.published and r.widget_approved and not r.portfolio_removed
      and r.widget_context=sha256(convert_to(o.id::text||s.name,'UTF8'))
      and (r.review_text||' '||s.name) !~* '(@|https?://|www\.|([0-9][^[:alpha:]]*){7})'
      and b.status<>'cancelled' and bo.visit_status='completed'
    order by r.created_at desc,r.id desc limit 12
$$;
revoke all on function public.get_minuta_portfolio_reviews(uuid),
  public.moderate_minuta_portfolio_review(uuid,uuid,bigint,text,text),
  public.get_minuta_review_widget(text) from public,anon,authenticated,service_role;
grant execute on function public.get_minuta_portfolio_reviews(uuid),
  public.moderate_minuta_portfolio_review(uuid,uuid,bigint,text,text) to authenticated;
grant execute on function public.get_minuta_review_widget(text) to anon,authenticated;
commit;
