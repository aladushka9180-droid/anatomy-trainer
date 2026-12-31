begin;
set local lock_timeout='3s';
set local statement_timeout='25s';

-- One quote and commit path. Always recalculate from the catalog under lock.
create function public.client_visit_v236(p_token uuid, p_ids uuid[] default null,
 p_date date default null,p_time time default null,p_revision text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 b public.bookings%rowtype; original uuid[]; selected uuid[]; items jsonb; old_items jsonb;
 price integer; duration integer; revision text; hours integer; max_moves integer;
 catalog jsonb; zone text; day date; slots jsonb; locked boolean; changing boolean;
 local_now timestamp; rules boolean; rule jsonb; sid uuid; result jsonb;
begin
 if p_token is null then raise exception 'booking_unavailable'; end if;
 select * into b from public.bookings where manage_token=p_token;
 if not found then raise exception 'booking_unavailable'; end if;
 if p_time is not null then
   perform pg_advisory_xact_lock(hashtextextended(b.id::text,7302));
   select * into b from public.bookings where manage_token=p_token for update;
   if not found then raise exception 'booking_unavailable'; end if;
 end if;
 select l.timezone,public.get_public_minuta_catalog_v5(o.public_slug)->'services' into zone,catalog
 from public.locations l join public.organizations o on o.id=l.organization_id
 where l.id=b.location_id and o.id=b.organization_id and l.active and o.status='active' and o.public_booking_enabled;
 if zone is null or b.status not in ('new','confirmed') or b.client_phone='0000000000'
   or exists(select from public.booking_outcomes where booking_id=b.id and visit_status<>'scheduled')
 then raise exception 'booking_unavailable'; end if;
 local_now:=timezone(zone,now());
 hours:=coalesce((b.booking_policy_snapshot->>'reschedule_cutoff_hours')::int,12);
 max_moves:=coalesce((b.booking_policy_snapshot->>'max_reschedules')::int,2);
 if local_now>b.booking_date+b.booking_time-make_interval(hours=>hours) or b.reschedule_count>=max_moves
   or b.booking_date+b.booking_time<=local_now then raise exception 'reschedule_too_late'; end if;
 select array_agg(i.service_id order by i.position),jsonb_agg(jsonb_build_object(
 'kind',i.item_kind,'service_id',i.service_id,'title',i.title,'price_rub',i.price_rub,
 'duration_minutes',i.duration_minutes,'extends_duration',i.extends_duration) order by i.position)
 into original,old_items from public.booking_session_items i where i.booking_id=b.id;
 original:=coalesce(original,array[b.service_id]);
 selected:=coalesce(p_ids,original);
 changing:=selected is distinct from original;
 day:=coalesce(p_date,b.booking_date);
 if day<local_now::date or day>greatest(b.booking_date,local_now::date+365) or cardinality(selected) not between 1 and 20
 then raise exception 'invalid_selection'; end if;
 locked:=coalesce(b.deposit_amount_rub,0)>0 or coalesce(b.payment_status,'not_required') not in ('not_required','')
 or coalesce(b.refund_status,'not_required') not in ('not_required','')
 or coalesce(b.booking_policy_snapshot ? 'repeat_materials',false)
 or exists(select from public.booking_policies where performer_id=b.performer_id and deposit_enabled)
 or exists(select from public.benefit_redemptions where booking_id=b.id and status<>'released')
 or exists(select from public.loyalty_redemptions where booking_id=b.id)
 or exists(select from public.booking_outcomes where booking_id=b.id and amount_rub>0)
 or exists(select from minuta_offer_private.booking_requests where booking_id=b.id)
 or exists(select from public.public_multi_resource_route_items_v176 where booking_id=b.id)
 or exists(select from public.public_multi_service_route_items_v167 where booking_id=b.id)
 or exists(select from public.flexible_booking_requests_v180 where booking_id=b.id)
 or exists(select from public.booking_session_items i left join public.services s on s.id=i.service_id
   where i.booking_id=b.id and (s.id is null or not i.extends_duration or i.price_rub<>s.price_rub or i.duration_minutes<>s.duration_minutes));
 if changing and locked then raise exception 'protected_booking'; end if;
 if changing then
   if (select count(distinct x) from unnest(selected) x)<>cardinality(selected) then raise exception 'invalid_selection'; end if;
   perform 1 from public.services where id=any(selected) order by id for share;
   select coalesce((select enabled from public.organization_booking_policy_settings where organization_id=b.organization_id),false) into rules;
   foreach sid in array selected loop
     if not exists(select from jsonb_array_elements(catalog) s where s->>'id'=sid::text and
      s->>'performer_id'=b.performer_id::text and (s->'location_ids') ? b.location_id::text)
      or not exists(select from public.services where id=sid and performer_id=b.performer_id and active and duration_minutes between 5 and 480)
      or exists(select from public.service_resource_requirements where service_id=sid and organization_id=b.organization_id and active)
     then raise exception 'service_unavailable'; end if;
     if rules then
       rule:=public.resolve_minuta_booking_policy(b.organization_id,b.location_id,sid);
       if rule='{}'::jsonb or coalesce((rule->>'deposit_value')::int,0)>0
         or (rule->>'reschedule_cutoff_hours')::int>hours or (rule->>'max_reschedules')::int<max_moves
         or (rule->>'cancel_cutoff_hours')::int>coalesce((b.booking_policy_snapshot->>'cancel_cutoff_hours')::int,12)
         then raise exception 'protected_booking'; end if;
     end if;
   end loop;
   select sum(s.price_rub),sum(s.duration_minutes),jsonb_agg(jsonb_build_object('kind',case when u.n=1 then 'primary' else 'addon' end,
     'service_id',s.id,'title',s.name,'price_rub',s.price_rub,'duration_minutes',s.duration_minutes,'extends_duration',true) order by u.n)
   into price,duration,items from unnest(selected) with ordinality u(id,n) join public.services s on s.id=u.id;
 else
   select coalesce(b.total_price_rub,s.price_rub),b.duration_minutes,
    coalesce(old_items,jsonb_build_array(jsonb_build_object('title',s.name,'service_id',s.id))) into price,duration,items
    from public.services s where s.id=b.service_id;
 end if;
 if price is null or price not between 0 and 10000000 or duration not between 5 and 480 then raise exception 'invalid_selection'; end if;
 revision:=encode(pg_catalog.sha256(convert_to(jsonb_build_array(b.id,b.booking_date,b.booking_time,b.reschedule_count,b.status,
  b.total_price_rub,b.duration_minutes,b.service_id,old_items,items,price,duration,day,zone,b.booking_policy_snapshot)::text,'utf8')),'hex');
 if p_time is not null then
   if p_revision is distinct from revision or p_date is null or p_ids is null then raise exception 'stale_selection'; end if;
   perform pg_advisory_xact_lock(hashtextextended(b.performer_id::text||day::text,0));
 end if;
 select coalesce(jsonb_agg(to_char(t,'HH24:MI') order by t),'[]') into slots from (
   select distinct v.booking_time t from public.get_available_slots(selected[1],day,day,b.id) v
   cross join lateral public.minuta_effective_day_schedule_v192(b.performer_id,day,b.organization_id,b.location_id) d
   where day+v.booking_time>local_now and v.booking_time>=d.start_time
    and day+v.booking_time+make_interval(mins=>duration)<=day+d.end_time
    and (d.break_start is null or v.booking_time>=d.break_end or day+v.booking_time+make_interval(mins=>duration)<=day+d.break_start)
    and public.minuta_booking_fits_active_shift(b.organization_id,b.location_id,b.performer_id,day,v.booking_time,duration)
    and public.minuta_slot_respects_booking_buffer(selected[1],day,v.booking_time,duration,b.id)
    and not exists(select from public.minuta_effective_days_off_v192(b.performer_id,day,b.organization_id,b.location_id) f
      where f.all_day or (v.booking_time<f.end_time and day+v.booking_time+make_interval(mins=>duration)>day+f.start_time))
    and not exists(select from public.bookings q where q.performer_id=b.performer_id and q.id<>b.id and q.status<>'cancelled'
     and q.slot_start<day+v.booking_time+make_interval(mins=>duration) and q.slot_end>day+v.booking_time)
    and not exists(select from public.group_booking_events g where g.performer_id=b.performer_id and g.event_date=day
     and g.status in ('published','closed') and day+g.start_time<day+v.booking_time+make_interval(mins=>duration)
     and day+g.start_time+make_interval(mins=>g.duration_minutes)>day+v.booking_time)
 ) available;
 result:=jsonb_build_object('code',b.booking_code,'zone',zone,'ids',selected,'locked',locked,'date',day,
  'today',local_now::date,'originalDate',b.booking_date,'originalTime',to_char(b.booking_time,'HH24:MI'),
  'slots',slots,'revision',revision,'duration',duration,'price',price,'remaining',max_moves-b.reschedule_count,
  'title',(select string_agg(e->>'title',' + ' order by n) from jsonb_array_elements(items) with ordinality x(e,n)));
 if p_time is null then return result; end if;
 if not(slots ? to_char(p_time,'HH24:MI')) or extract(second from p_time)<>0 or p_time>=time '24:00' then raise exception 'slot_unavailable'; end if;
 if not changing and b.booking_date=day and b.booking_time=p_time then return result; end if;
 if changing then
   delete from public.booking_session_items where booking_id=b.id;
   insert into public.booking_session_items(booking_id,performer_id,position,item_kind,service_id,title,duration_minutes,price_rub,extends_duration)
    select b.id,b.performer_id,n,e->>'kind',(e->>'service_id')::uuid,e->>'title',(e->>'duration_minutes')::int,(e->>'price_rub')::int,true
    from jsonb_array_elements(items) with ordinality x(e,n);
   insert into public.booking_session_revisions(booking_id,performer_id,items,total_price_rub,total_duration_minutes)
    values(b.id,b.performer_id,items,price,duration);
 end if;
 update public.bookings set service_id=selected[1],duration_minutes=duration,total_price_rub=price,
   booking_date=day,booking_time=p_time,status='new',reschedule_count=reschedule_count+1,client_confirmed_at=null
   where id=b.id returning * into b;
 return result||jsonb_build_object('status',b.status);
end $$;
revoke all on function public.client_visit_v236(uuid,uuid[],date,time,text) from public;
grant execute on function public.client_visit_v236(uuid,uuid[],date,time,text) to anon,authenticated;

-- The account supplies only tokens already linked to its authenticated identity.
create function public.visit_family_v236(p_tokens uuid[]) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(x.name order by x.latest desc),'[]')
 from (select g.name,max(b.created_at) latest from public.bookings b
 join public.guest_bookings_v207 link on link.booking_id=b.id and link.organization_id=b.organization_id
 join public.client_guests_v207 g on g.id=link.guest_id and g.organization_id=b.organization_id
 where b.manage_token=any(p_tokens[1:80]) and length(trim(g.name)) between 1 and 80
 group by g.name order by latest desc limit 20) x;
$$;
revoke all on function public.visit_family_v236(uuid[]) from public;
grant execute on function public.visit_family_v236(uuid[]) to anon,authenticated;

create function public.history_materials_v236(p_ids uuid[],p_org uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 perform public.get_minuta_inventory_role(p_org);
 return (select coalesce(jsonb_object_agg(v.id,v.items),'{}') from (
 select b.id,jsonb_agg(jsonb_build_object('name',i.name,'quantity',m.actual,'unit',i.unit) order by i.name) items
 from public.bookings b join public.booking_outcomes o on o.booking_id=b.id and o.visit_status='completed'
 cross join lateral public.visit_material_actual(b.id) m
 join public.inventory_items i on i.id=m.item and i.organization_id=b.organization_id
 where b.organization_id=p_org and b.id=any(p_ids[1:48]) and b.status<>'cancelled' and m.actual>0 group by b.id) v);
end $$;
revoke all on function public.history_materials_v236(uuid[],uuid) from public,anon;
grant execute on function public.history_materials_v236(uuid[],uuid) to authenticated;

-- The calendar reader can see only a single event, never the management token.
create table public.visit_feed_v236(
 booking_id uuid primary key references public.bookings(id) on delete cascade,
 secret uuid unique not null default gen_random_uuid(), created_at timestamptz not null default now()
);
alter table public.visit_feed_v236 enable row level security;
revoke all on public.visit_feed_v236 from public,anon,authenticated,service_role;
create function public.visit_subscription_v236(p_token uuid,p_action text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare k uuid; bid uuid;
begin
 select id into bid from public.bookings where manage_token=p_token;
 if bid is null then raise exception 'booking_unavailable'; end if;
 if p_action='subscribe' then
   insert into public.visit_feed_v236(booking_id) select id from public.bookings where id=bid and status in ('confirmed','new')
     on conflict(booking_id) do nothing;
 elsif p_action='revoke' then delete from public.visit_feed_v236 where booking_id=bid;
 elsif p_action is distinct from 'check' then raise exception 'invalid_action'; end if;
 select secret into k from public.visit_feed_v236 where booking_id=bid;
 return jsonb_build_object('key',k);
end $$;
revoke all on function public.visit_subscription_v236(uuid,text) from public;
grant execute on function public.visit_subscription_v236(uuid,text) to anon,authenticated;

create function public.visit_calendar_v236(p_secret uuid) returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('start',(b.booking_date+b.booking_time) at time zone l.timezone,
 'duration',b.duration_minutes,'cancelled',b.status='cancelled','created',f.created_at,
 'title',coalesce((select string_agg(i.title,' + ' order by i.position) from public.booking_session_items i where i.booking_id=b.id),s.name),
 'master',p.display_name,'revision',b.reschedule_count)
 from public.visit_feed_v236 f join public.bookings b on b.id=f.booking_id
 join public.services s on s.id=b.service_id join public.performer_profiles p on p.id=b.performer_id
 join public.locations l on l.id=b.location_id and l.organization_id=b.organization_id
 where f.secret=p_secret and b.booking_date>=current_date-90;
$$;
revoke all on function public.visit_calendar_v236(uuid) from public;
grant execute on function public.visit_calendar_v236(uuid) to anon,authenticated;

create table public.support_image_v236(
 conversation uuid primary key references public.message_conversations_v162(id) on delete cascade,
 image text not null check(length(image) between 8 and 320000 and image ~ '^/9j/[A-Za-z0-9+/]+=*$')
);
alter table public.support_image_v236 enable row level security;
revoke all on public.support_image_v236 from public,anon,authenticated,service_role;
create function public.support_image_read_v236(p_thread uuid) returns text language sql stable security definer set search_path='' as $$
 select image from public.support_image_v236 where conversation=p_thread and public.minuta_message_support_can_access_v162(p_thread);
$$;
revoke all on function public.support_image_read_v236(uuid) from public,anon;
grant execute on function public.support_image_read_v236(uuid) to authenticated;
create function public.visit_help_v236(p_session_token text,p_code text,p_id uuid default null,p_body text default null,p_image text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cap jsonb; opened jsonb; thread uuid; ticket text; live boolean; result jsonb;
begin
 cap:=public.get_minuta_client_message_capability_v162(p_session_token,p_code);
 live:=coalesce((cap->>'support_enabled')::boolean,false) and exists(select from public.message_support_agents_v162 where active);
 if p_id is not null then
   if not live or coalesce(length(trim(p_body)),0) not between 1 and 2000 then raise exception 'support_unavailable'; end if;
   opened:=public.open_minuta_client_support_v162(p_session_token,p_code,p_id,p_body);
   thread:=(opened->>'conversation_id')::uuid;
   if p_image is not null and (opened->>'replayed')::boolean is false then
      insert into public.support_image_v236 values(thread,p_image) on conflict do nothing;
   end if;
 end if;
 select c.id,r.state into thread,ticket from public.message_conversations_v162 c
 join public.message_support_requests_v162 r on r.conversation_id=c.id
 join public.bookings b on b.id=c.primary_booking_id and b.booking_code=p_code
 where public.minuta_message_client_can_access_v162(p_session_token,c.id)
 order by r.created_at desc limit 1;
 if thread is not null then
   select jsonb_agg(jsonb_build_object('text',m->>'body','mine',m->>'sender_role'='client') order by (m->>'sequence')::bigint)
   into result from jsonb_array_elements(public.get_minuta_client_message_timeline_v162(p_session_token,thread,null,9007199254740991,25)->'items') m
   where m->>'entry_kind'='message' and m->>'message_kind'='text';
 end if;
 return jsonb_build_object('enabled',live,'state',ticket,'items',coalesce(result,'[]'));
end $$;
revoke all on function public.visit_help_v236(text,text,uuid,text,text) from public;
grant execute on function public.visit_help_v236(text,text,uuid,text,text) to anon,authenticated;
commit;
