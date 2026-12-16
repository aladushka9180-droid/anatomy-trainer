-- Offline only, before any decisions. No automatic rollback or erasure of history.
begin;
set local lock_timeout='2s';
set local statement_timeout='30s';
lock table public.booking_reviews in access exclusive mode;
lock table public.minuta_review_actions in access exclusive mode;
do $guard$
declare target regprocedure:='public.get_provider_booking_reviews()'::regprocedure;
begin
  if exists(select from public.minuta_review_actions)
    or exists(select from public.booking_reviews where portfolio_removed or widget_approved or moderation_revision<>0)
    then raise exception 'review_history_present'; end if;
  execute replace(pg_get_functiondef(target),'and review.performer_id = auth.uid() and not review.portfolio_removed',
    'and review.performer_id = auth.uid()');
  if (select encode(sha256(convert_to(replace(prosrc,chr(13)||chr(10),chr(10)),'UTF8')),'hex') from pg_proc where oid=target)
    is distinct from '344e07477a6f904f4b3143af1c9b71d764d94786bdca72ede5011dab664d5339'
    then raise exception 'legacy_restore_mismatch'; end if;
end
$guard$;
drop function public.get_minuta_review_widget(text);
drop function public.moderate_minuta_portfolio_review(uuid,uuid,bigint,text,text);
drop function public.get_minuta_portfolio_reviews(uuid);
drop trigger minuta_review_guard on public.booking_reviews;
drop function public.minuta_review_guard();
drop table public.minuta_review_actions;
alter table public.booking_reviews drop constraint minuta_review_publication_state,
  drop column portfolio_removed, drop column widget_approved, drop column widget_context, drop column moderation_revision;
commit;
