begin;
drop function public.visit_help_v236(text,text,uuid,text,text),public.support_image_read_v236(uuid);
do $$ begin if not exists(select from public.support_image_v236) then drop table public.support_image_v236; end if; end $$;
drop function public.visit_calendar_v236(uuid), public.visit_subscription_v236(uuid,text),
 public.history_materials_v236(uuid[],uuid),public.visit_family_v236(uuid[]),public.client_visit_v236(uuid,uuid[],date,time,text);
-- Preserve issued subscriptions and real appointments. Only drop an empty store during rehearsal.
do $$ begin if not exists(select from public.visit_feed_v236) then drop table public.visit_feed_v236; end if; end $$;
commit;
