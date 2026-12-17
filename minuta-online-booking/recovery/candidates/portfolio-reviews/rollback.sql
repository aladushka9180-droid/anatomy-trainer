-- Offline only, before any decisions. No automatic rollback or erasure of history.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
lock table public.bookings,public.services in share row exclusive mode;
lock table public.booking_reviews in access exclusive mode;
lock table public.minuta_review_actions in access exclusive mode;
lock table public.minuta_review_bindings in access exclusive mode;
do $guard$
declare src record; f regprocedure;
begin
  if exists(select from public.booking_reviews r
    left join public.bookings b on b.id=r.booking_id
    left join public.services s on s.id=r.service_id
    left join public.organizations o on o.id=b.organization_id
    where o.id is null
      or (not public.minuta_review_matches(r,b)
        and not (b.id is not null and s.id is not null
          and b.client_account_id is null and r.client_account_id is not null
          and b.performer_id=r.performer_id and s.performer_id=r.performer_id
          and b.service_id=r.service_id)))
    then raise exception 'review_binding_rollback_failed'; end if;
  if exists(select from public.minuta_review_actions)
    or exists(select from public.booking_reviews where portfolio_removed or widget_approved or moderation_revision<>0)
    then raise exception 'review_history_present'; end if;
  if (select count(*) from public.minuta_review_sources)<>6 then raise exception 'legacy_source_missing'; end if;
  for src in select * from public.minuta_review_sources loop
    f:=src.signature::regprocedure;
    if pg_get_functiondef(f) is distinct from src.patched or not exists(select from pg_proc
      where oid=f and proowner=src.owner_id and proacl is not distinct from src.grants)
      then raise exception 'legacy_reader_drift %',f; end if;
    execute src.original;
    if pg_get_functiondef(f) is distinct from src.original then raise exception 'legacy_restore_mismatch %',f; end if;
  end loop;
end
$guard$;
drop function public.get_minuta_review_widget(text,text);
drop function public.moderate_minuta_portfolio_review(uuid,uuid,bigint,text,text,boolean);
drop function public.get_minuta_portfolio_reviews(uuid);
drop trigger minuta_review_guard on public.booking_reviews;
drop function public.minuta_review_guard();
drop trigger minuta_review_booking on public.bookings;
drop trigger minuta_review_service on public.services;
drop trigger minuta_review_bind on public.booking_reviews;
drop function public.minuta_review_revoke();
drop function public.minuta_review_bind();
drop function public.minuta_review_matches(public.booking_reviews,public.bookings);
drop function public.minuta_review_edition(public.booking_reviews,uuid,text);
drop table public.minuta_review_bindings,public.minuta_review_sources;
drop table public.minuta_review_actions;
alter table public.booking_reviews drop constraint minuta_review_publication_state,
  drop column portfolio_removed, drop column widget_approved, drop column widget_context, drop column moderation_revision;
commit;
