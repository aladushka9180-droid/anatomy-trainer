-- Offline candidate only. No changes to the client product or existing publication defaults.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
-- Keep the preflight and original identity snapshot in the same write-free window.
lock table public.bookings,public.services in share row exclusive mode;
lock table public.booking_reviews in access exclusive mode;
do $guard$
begin
  if not exists(select from pg_class where oid='public.booking_reviews'::regclass and relrowsecurity)
    or exists(select from pg_proc where pronamespace='public'::regnamespace and proname in
      ('minuta_review_guard','get_minuta_portfolio_reviews','moderate_minuta_portfolio_review','get_minuta_review_widget'))
    or not exists(select from pg_proc where oid='public.get_provider_booking_reviews()'::regprocedure
      and prosecdef and encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex')
      ='344e07477a6f904f4b3143af1c9b71d764d94786bdca72ede5011dab664d5339')
    then raise exception 'unexpected_review_schema'; end if;
  if exists(select from public.booking_reviews r
    left join public.bookings b on b.id=r.booking_id
    left join public.services s on s.id=r.service_id
    left join public.organizations o on o.id=b.organization_id
    where o.id is null
      or (b.client_account_id is distinct from r.client_account_id
        and not (b.client_account_id is null and r.client_account_id is not null))
      or b.performer_id is distinct from r.performer_id or s.performer_id is distinct from r.performer_id
      or b.service_id is distinct from r.service_id)
    then raise exception 'review_binding_preflight_failed'; end if;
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
  organization_id uuid not null, review_id uuid not null, actor_id uuid,
  operation text not null check(operation in ('show','hide','approve','withdraw','remove','restore','revoke')),
  revision bigint not null, occurred_at timestamptz not null default clock_timestamp(),
  edition bytea, reason text,
  check(operation='revoke' or actor_id is not null),
  check(operation not in ('approve','revoke') or edition is not null),
  unique(review_id,revision,operation)
);
alter table public.minuta_review_actions enable row level security;
revoke all on public.minuta_review_actions from public,anon,authenticated,service_role;
revoke all on sequence public.minuta_review_actions_id_seq from public,anon,authenticated,service_role;

-- Pin the existing review identity without changing client sessions or backfilling booking rows.
create table public.minuta_review_bindings(
  review_id uuid primary key references public.booking_reviews(id) on delete cascade,
  organization_id uuid not null,booking_id uuid not null,client_account_id uuid not null,
  performer_id uuid not null,service_id uuid not null
);
alter table public.minuta_review_bindings enable row level security;
revoke all on public.minuta_review_bindings from public,anon,authenticated,service_role;

insert into public.minuta_review_bindings
  select r.id,b.organization_id,r.booking_id,r.client_account_id,r.performer_id,r.service_id
  from public.booking_reviews r join public.bookings b on b.id=r.booking_id
  where b.organization_id is not null;

create function public.minuta_review_matches(r public.booking_reviews,b public.bookings)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from public.minuta_review_bindings k
    where k.review_id=r.id and k.booking_id=b.id and r.booking_id=b.id
      and k.organization_id=b.organization_id
      and k.client_account_id=r.client_account_id and b.client_account_id=r.client_account_id
      and k.service_id=r.service_id and b.service_id=r.service_id
      and k.performer_id=r.performer_id and b.performer_id=r.performer_id
      and exists(select from public.services s where s.id=r.service_id and s.performer_id=r.performer_id))
$$;
revoke all on function public.minuta_review_matches(public.booking_reviews,public.bookings) from public,anon,authenticated,service_role;

create function public.minuta_review_bind() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.minuta_review_bindings
    select new.id,b.organization_id,b.id,new.client_account_id,new.performer_id,new.service_id
    from public.bookings b where b.id=new.booking_id and b.organization_id is not null
      and b.client_account_id=new.client_account_id and b.performer_id=new.performer_id and b.service_id=new.service_id;
  return new;
end $$;
revoke all on function public.minuta_review_bind() from public,anon,authenticated,service_role;
create trigger minuta_review_bind after insert on public.booking_reviews
  for each row execute function public.minuta_review_bind();

-- No API allows editing the original identity. A detached booking can still exist without an account.
create function public.minuta_review_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare reason text; org uuid; matches boolean; changed boolean;
begin
  if old.portfolio_removed and new.portfolio_removed then
    raise exception using errcode='42501',message='review_archived';
  end if;
  if row(new.id,new.service_id,new.performer_id,new.booking_id,new.client_account_id,new.created_at)
    is distinct from row(old.id,old.service_id,old.performer_id,old.booking_id,old.client_account_id,old.created_at)
    then raise exception using errcode='42501',message='review_identity_locked'; end if;
  changed:=row(new.review_text,new.rating) is distinct from row(old.review_text,old.rating);
  select k.organization_id,public.minuta_review_matches(old::public.booking_reviews,b) into org,matches
    from public.minuta_review_bindings k join public.bookings b on b.id=k.booking_id where k.review_id=old.id;
  -- The v61 writer already owns the review. Never wait here for v155's booking lock.
  if pg_trigger_depth()=1 then
    begin
      perform 1 from public.bookings b where b.id=old.booking_id
        and public.minuta_review_matches(old::public.booking_reviews,b) for share nowait;
      if not found then raise exception using errcode='42501',message='review_identity_changed'; end if;
    exception when lock_not_available then
      raise exception using errcode='55P03',message='review_busy';
    end;
  end if;
  if matches is not true then
    if pg_trigger_depth()<2 or new.published or changed or old.portfolio_removed<>new.portfolio_removed then
      raise exception using errcode='42501',message='review_identity_changed';
    end if;
    reason:='binding_changed';
  elsif changed then reason:='content_changed';
  elsif new.portfolio_removed then reason:='removed';
  elsif not new.published then reason:='hidden';
  elsif old.widget_approved and not new.widget_approved then
    reason:=case when pg_trigger_depth()>1 then 'service_changed' else 'withdrawn' end;
  end if;
  if old.published is distinct from new.published and pg_trigger_depth()=1
     and not exists(select from public.organization_memberships m join public.organizations o on o.id=m.organization_id
       where m.user_id=auth.uid() and m.user_id=old.performer_id and m.active and o.status='active'
       and m.organization_id=org and m.role in ('owner','admin','specialist')) then
    raise exception using errcode='42501',message='review_access_denied';
  end if;
  if reason is not null then new.widget_approved:=false; end if;
  if not new.widget_approved then new.widget_context:=null; end if;
  new.moderation_revision:=old.moderation_revision+1;
  if old.widget_approved and not new.widget_approved then
    insert into public.minuta_review_actions(organization_id,review_id,actor_id,operation,revision,edition,reason)
      values(org,old.id,auth.uid(),'revoke',new.moderation_revision,old.widget_context,reason);
  end if;
  return new;
end $$;
revoke all on function public.minuta_review_guard() from public,anon,authenticated,service_role;
create trigger minuta_review_guard before update on public.booking_reviews
  for each row execute function public.minuta_review_guard();

create function public.minuta_review_revoke() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_table_name='bookings' then
    update public.booking_reviews r set published=false,widget_approved=false
      where r.booking_id=new.id and not r.portfolio_removed and (r.published or r.widget_approved)
        and exists(select from public.minuta_review_bindings k where k.review_id=r.id);
  else
    update public.booking_reviews r set widget_approved=false,
      published=case when old.performer_id is distinct from new.performer_id then false else r.published end
      where r.service_id=new.id and not r.portfolio_removed
        and (r.widget_approved or (old.performer_id is distinct from new.performer_id and r.published))
        and exists(select from public.minuta_review_bindings k where k.review_id=r.id);
  end if;
  return new;
end $$;
revoke all on function public.minuta_review_revoke() from public,anon,authenticated,service_role;
create trigger minuta_review_booking after update on public.bookings
  for each row when (old.client_account_id is distinct from new.client_account_id
    or old.service_id is distinct from new.service_id or old.performer_id is distinct from new.performer_id
    or old.organization_id is distinct from new.organization_id)
  execute function public.minuta_review_revoke();
create trigger minuta_review_service after update on public.services
  for each row when (old.name is distinct from new.name or old.performer_id is distinct from new.performer_id)
  execute function public.minuta_review_revoke();

create function public.minuta_review_edition(r public.booking_reviews,org uuid,service_name text)
returns bytea language sql immutable set search_path='' as $$
  select sha256(convert_to(jsonb_build_array(org,r.id,r.booking_id,r.performer_id,r.service_id,
    r.client_account_id,service_name,r.rating,r.review_text,extract(epoch from r.created_at))::text,'UTF8'))
$$;
revoke all on function public.minuta_review_edition(public.booking_reviews,uuid,text) from public,anon,authenticated,service_role;

-- Fail closed on any legacy definition drift. Only change the review JOIN.
create table public.minuta_review_sources(
  signature text primary key, original text not null, patched text not null,
  owner_id oid not null, grants aclitem[]
);
alter table public.minuta_review_sources enable row level security;
revoke all on public.minuta_review_sources from public,anon,authenticated,service_role;
do $legacy$
declare spec record; f regprocedure; ddl text; body text; repl text; updated text; acl aclitem[]; owner_id oid;
begin
  for spec in select * from (values
    ('public.get_provider_booking_reviews()','344e07477a6f904f4b3143af1c9b71d764d94786bdca72ede5011dab664d5339','booking.id = review.booking_id','review','booking'),
    ('public.get_public_booking_reviews()','5d82cd2c748963173a1010b25ffd39823e071e88890b9ecd9ab7b2156de4012d','booking.id = review.booking_id','review','booking'),
    ('public.get_client_bookings_v2(text)','7e18e1896be7509ab967d170fa3d68f9db76c31318a54f59ccb39d4d061d5a84','review.booking_id = booking.id','review','booking'),
    ('public.get_client_bookings_v3(text)','3170303328b9dc187fd24e9722e85b9aeaef05bc06384d66617c210783639e09','review.booking_id=booking.id','review','booking'),
    ('public.get_public_service_cards_v159(uuid[])','998b22d43238c077450ae16aa858febe8b84be1e13aa96cdc1c3d000475f1fc5','b.id=r.booking_id','r','b'),
    ('public.get_public_service_reviews_v159(uuid)','79a2926109ffe07780c6643ea3311873692371e38cb9d225aad46e860433a87d','b.id=r.booking_id','r','b')
  ) rules(signature,digest,anchor,r,b)
  loop
    f:=spec.signature::regprocedure;
    select pg_get_functiondef(oid),prosrc,proacl,proowner into strict ddl,body,acl,owner_id from pg_proc
      where oid=f and prosecdef and proconfig=array['search_path=""']::text[]
        and pg_get_userbyid(proowner)='postgres';
    if has_function_privilege('anon',f,'execute') is distinct from (spec.signature<>'public.get_provider_booking_reviews()')
       or not has_function_privilege('authenticated',f,'execute')
       or exists(select from aclexplode(coalesce(acl,acldefault('f',owner_id))) a
         where a.grantee=0 and a.privilege_type='EXECUTE')
       or (spec.signature='public.get_client_bookings_v3(text)' and (
         has_function_privilege('service_role',f,'execute') or
         obj_description(f,'pg_proc') is distinct from 'minuta_client_identity_v155'))
      then raise exception 'review_reader_acl_drift %',f; end if;
    if encode(sha256(convert_to(replace(body,chr(13),''),'UTF8')),'hex')<>spec.digest
       or cardinality(string_to_array(body,spec.anchor))<>2 then raise exception 'review_reader_drift %',f; end if;
    repl:=spec.anchor||format(' and not %s.portfolio_removed and public.minuta_review_matches(%s,%s)',spec.r,spec.r,spec.b);
    execute replace(ddl,spec.anchor,repl);
    select pg_get_functiondef(oid) into strict updated from pg_proc where oid=f and prosrc=replace(body,spec.anchor,repl)
      and proacl is not distinct from acl and proowner=owner_id;
    insert into public.minuta_review_sources values(spec.signature,ddl,updated,owner_id,acl);
  end loop;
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
    'edition',encode(public.minuta_review_edition(r,p_organization,s.name),'hex'),
    'approved',r.widget_approved,'eligible',coalesce(enabled and s.active and b.status<>'cancelled'
      and bo.visit_status='completed' and bookable and s.performer_id=actor and b.service_id=s.id
      and (not r.widget_approved or r.widget_context=public.minuta_review_edition(r,b.organization_id,s.name))
      and (r.review_text||' '||s.name) !~* '(@|https?://|www\.|([0-9][^[:alpha:]]*){7})',false),
    'history',coalesce((select jsonb_agg(jsonb_build_object('action',h.operation,'at',h.occurred_at,'reason',h.reason)
      order by h.revision desc,h.id desc) from public.minuta_review_actions h
      where h.organization_id=p_organization and h.review_id=r.id and (h.actor_id=actor or h.operation='revoke')),'[]'::jsonb)
  ) order by r.created_at desc,r.id desc),'[]'::jsonb) into items
    from public.booking_reviews r join public.bookings b on b.id=r.booking_id
    join public.services s on s.id=r.service_id
    left join public.booking_outcomes bo on bo.booking_id=b.id
    where r.performer_id=actor and b.organization_id=p_organization and b.performer_id=actor
      and public.minuta_review_matches(r,b)
      and (member_role='owner' or not r.portfolio_removed);
  return jsonb_build_object('organization_id',p_organization,'actor_id',actor,'role',member_role,
    'slug',slug,'widget_key',encode(sha256(convert_to(p_organization::text||slug,'UTF8')),'hex'),'enabled',enabled,'items',items);
end $$;

create function public.moderate_minuta_portfolio_review(
  p_organization uuid,p_review uuid,p_revision bigint,p_action text,p_edition text,p_permission_confirmed boolean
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
      and public.minuta_review_matches(v,b)
    for update of v nowait for share of b nowait;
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
          and p_permission_confirmed is true
          and encode(public.minuta_review_edition(r,p_organization,s.name),'hex')=p_edition
          and (r.review_text||' '||s.name) !~* '(@|https?://|www\.|([0-9][^[:alpha:]]*){7})'))
    for share of s,bo nowait)
    then raise exception using errcode='22023',message='review_not_eligible'; end if;
  update public.booking_reviews set portfolio_removed=(p_action='remove'),
    published=case when p_action='show' then true when p_action in ('remove','restore','hide') then false else published end,
    widget_approved=(p_action='approve'),
    widget_context=case when p_action='approve' then decode(p_edition,'hex') end
    where id=p_review returning * into r;
  insert into public.minuta_review_actions(organization_id,review_id,actor_id,operation,revision,edition,reason)
    values(p_organization,p_review,actor,p_action,r.moderation_revision,r.widget_context,
           case when p_action='approve' then 'performer_confirmed_permission' end);
  return jsonb_build_object('organization_id',p_organization,'actor_id',actor,'review_id',p_review,
    'revision',r.moderation_revision::text,'action',p_action);
exception when lock_not_available then
  raise exception using errcode='55P03',message='review_busy';
end $$;

-- Bind the public link to the organization even if a slug is reassigned. No author, booking, phone, identifier, or private metadata.
create function public.get_minuta_review_widget(p_slug text,p_key text) returns table(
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
      and public.minuta_review_matches(r,b)
      and p_key=encode(sha256(convert_to(o.id::text||p_slug,'UTF8')),'hex')
      and r.widget_context=public.minuta_review_edition(r,o.id,s.name)
      and (r.review_text||' '||s.name) !~* '(@|https?://|www\.|([0-9][^[:alpha:]]*){7})'
      and b.status<>'cancelled' and bo.visit_status='completed'
    order by r.created_at desc,r.id desc limit 12
$$;
revoke all on function public.get_minuta_portfolio_reviews(uuid),
  public.moderate_minuta_portfolio_review(uuid,uuid,bigint,text,text,boolean),
  public.get_minuta_review_widget(text,text) from public,anon,authenticated,service_role;
grant execute on function public.get_minuta_portfolio_reviews(uuid),
  public.moderate_minuta_portfolio_review(uuid,uuid,bigint,text,text,boolean) to authenticated;
grant execute on function public.get_minuta_review_widget(text,text) to anon,authenticated;
commit;
