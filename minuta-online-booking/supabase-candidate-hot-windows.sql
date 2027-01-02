-- Candidate only. Expand alongside v101/v153/v170/v122; no changes to catalogue prices.
-- Installation and removal require independent review, a backup and rehearsal.
begin;
set local lock_timeout='3s';
set local statement_timeout='45s';

create schema minuta_hot;
revoke all on schema minuta_hot from public,anon,authenticated,service_role;

create table minuta_hot.settings (
  organization_id uuid not null references public.organizations,
  location_id uuid not null references public.locations,
  revision uuid not null default gen_random_uuid(),
  discount integer not null check(discount between 1 and 99),
  min_price integer not null check(min_price between 0 and 1000000),
  lead integer not null check(lead between 15 and 10080),
  after_cancel boolean not null,
  transfer text not null check(transfer in ('keep','reprice')),
  primary key(organization_id,location_id)
);
create table minuta_hot.offers (
  id uuid primary key default gen_random_uuid(),
  revision uuid not null default gen_random_uuid(),
  organization_id uuid not null references public.organizations,
  location_id uuid not null references public.locations,
  performer_id uuid not null,
  service_id uuid not null references public.services,
  day date not null, start_time time not null,
  duration integer not null check(duration between 5 and 480),
  start_at timestamptz not null, expires_at timestamptz not null,
  base integer not null check(base between 1 and 1000000),
  price integer not null check(price>0 and price<base),
  state text not null default 'active' check(state in ('active','taken','removed','expired')),
  transfer text not null check(transfer in ('keep','reprice')),
  created_at timestamptz not null default clock_timestamp(),
  creator uuid not null,
  check(start_at-expires_at between interval '15 minutes' and interval '7 days' and expires_at>created_at)
);
create unique index hot_active on minuta_hot.offers(location_id,service_id,day,start_time) where state='active';
create index hot_team on minuta_hot.offers(organization_id,location_id,day);
create index hot_person on minuta_hot.offers(performer_id,day) where state='active';
create table minuta_hot.receipts (
  request_id uuid primary key,
  fingerprint bytea not null, actor uuid, object_id uuid not null,
  result jsonb not null
);
-- A new version is generated on each accepted move, including a return to the first slot.
create table minuta_hot.terms (
  booking_id uuid primary key references public.bookings,
  revision uuid not null default gen_random_uuid(),
  first_offer uuid not null references minuta_hot.offers,
  current_offer uuid references minuta_hot.offers,
  transfer text not null check(transfer in ('keep','reprice')),
  base integer not null, price integer not null check(price>0 and price<=base)
);
create unique index hot_first on minuta_hot.terms(first_offer);
create unique index hot_current on minuta_hot.terms(current_offer);
-- Never trust a client-set GUC or a transport flag as authority to move a discounted visit.
create table minuta_hot.moving (
 booking_id uuid primary key, xid xid8 not null, day date not null, start_time time not null
);
revoke all on all tables in schema minuta_hot from public,anon,authenticated,service_role;
alter table minuta_hot.settings enable row level security;
alter table minuta_hot.offers enable row level security;
alter table minuta_hot.receipts enable row level security;
alter table minuta_hot.terms enable row level security;
alter table minuta_hot.moving enable row level security;

create function minuta_hot.digest(v jsonb) returns bytea
language sql immutable strict set search_path='' as $$
 select pg_catalog.sha256(pg_catalog.convert_to(v::text,'UTF8'))
$$;

-- The connected calendar exposes today and the next seven dates, inclusive.
create function minuta_hot.calendar_days(at_time timestamptz default statement_timestamp()) returns daterange
language sql stable strict set search_path='' as $$
 select daterange(first_day,first_day+8,'[)') from (select (at_time at time zone 'Europe/Samara')::date as first_day) d
$$;

create function minuta_hot.guard_scope(org uuid,loc uuid,who uuid default null)
returns text language plpgsql stable set search_path='' as $$
declare who_role text;
begin
 who_role:=public.get_minuta_schedule_role(org);
 if who_role is null or who_role not in ('owner','admin','specialist') or auth.uid() is null
    or (who_role='specialist' and who is not null and who<>auth.uid())
    or not exists(select 1 from public.locations l where l.id=loc and l.active and l.organization_id=org
                  and l.timezone='Europe/Samara') then
    raise exception 'denied' using errcode='42501';
 end if;
 return who_role;
end $$;

-- Existing connected booking v2 only supports Europe/Samara; no local time guessing.
-- No price change when an existing deposit, package or redeemed loyalty value needs settlement.
create function minuta_hot.catalog(org uuid,loc uuid)
returns table(sid uuid,who uuid,label text,base integer,minutes integer,slug text)
language sql stable set search_path='' as $$
 select s.id,s.performer_id,s.name::text,s.price_rub,s.duration_minutes,o.public_slug::text
 from public.organizations o join public.locations l on l.organization_id=o.id and l.id=loc
 join public.organization_memberships m on m.organization_id=o.id and m.active and m.is_bookable
 join public.services s on s.performer_id=m.user_id and s.active
 where o.id=org and o.status='active' and o.public_booking_enabled and l.active and l.timezone='Europe/Samara'
 and s.price_rub between 2 and 1000000 and s.duration_minutes between 5 and 480
 and (not exists(select 1 from public.organization_booking_policy_settings bp where bp.organization_id=o.id and bp.enabled)
      or public.resolve_minuta_booking_policy(o.id,l.id,s.id)->>'deposit_mode'='none')
$$;
create function minuta_hot.describe_offer(v minuta_hot.offers) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('offerId',v.id,'revision',v.revision,'locationId',v.location_id,
  'serviceId',v.service_id,'date',v.day,'time',to_char(v.start_time,'HH24:MI'),'startsAt',v.start_at,
  'endsAt',v.start_at+make_interval(mins=>v.duration),'expiresAt',v.expires_at,'duration',v.duration,
  'base',v.base*100,'price',v.price*100,'bonuses',false)
$$;

create function public.get_minuta_hot_windows_v1(p_slug text,p_location uuid,p_service uuid,p_start date,p_end date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org uuid; out_list jsonb; days daterange:=minuta_hot.calendar_days();
begin
 if p_start is null or p_end is null or p_end-p_start not between 0 and 30 then raise exception 'invalid';end if;
 p_start:=greatest(p_start,lower(days));p_end:=least(p_end,upper(days)-1);
 if p_start>p_end then return '[]'::jsonb;end if;
 select id into org from public.organizations where public_slug=lower(trim(p_slug)) and status='active' and public_booking_enabled;
 if org is null then return '[]'::jsonb;end if;
 if not exists(select 1 from minuta_hot.offers h where h.organization_id=org and h.location_id=p_location and h.service_id=p_service
  and h.state='active' and h.day between p_start and p_end and h.expires_at>statement_timestamp()) then return '[]'::jsonb;end if;
 select jsonb_agg(minuta_hot.describe_offer(h) order by h.start_at) into out_list
 from minuta_hot.offers h
 join minuta_hot.catalog(org,p_location) c on c.sid=h.service_id and c.who=h.performer_id and c.base=h.base and c.minutes=h.duration
 where h.organization_id=org and h.location_id=p_location and h.service_id=p_service and h.day between p_start and p_end
 and h.state='active' and h.expires_at>statement_timestamp()
 and exists(select 1 from public.get_public_minuta_available_slots_v101(p_slug,p_location,p_service,p_start,p_end) a
            where a.booking_date=h.day and a.booking_time=h.start_time);
 return coalesce(out_list,'[]'::jsonb);
end $$;

-- A forwarded URL names one offer. The caller must supply the already resolved, published profile.
create function public.resolve_minuta_hot_window_v1(p_slug text,p_location uuid,p_offer_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select found.item from minuta_hot.offers h
 join public.organizations org on org.id=h.organization_id and org.public_slug=lower(trim(p_slug))
 cross join lateral jsonb_array_elements(public.get_minuta_hot_windows_v1(
   org.public_slug,p_location,h.service_id,h.day,h.day)) as found(item)
 where h.id=p_offer_id and h.location_id=p_location and found.item->>'offerId'=p_offer_id::text
$$;

create function minuta_hot.require_slot(org uuid,loc uuid,sid uuid,d date,t time,amt integer,minutes integer)
returns uuid language plpgsql set search_path='' as $$
declare c record;
begin
 if (d <@ minuta_hot.calendar_days()) is not true then raise exception 'slot_unavailable';end if;
 select * into c from minuta_hot.catalog(org,loc) s where s.sid=$3;
 if not found or c.base is distinct from amt or c.minutes is distinct from minutes
 then raise exception 'hot_terms_changed';end if;
 if not exists(select 1 from public.get_public_minuta_available_slots_v101(c.slug,loc,sid,d,d) a
               where a.booking_date=d and a.booking_time=t) then raise exception 'slot_unavailable';end if;
 return c.who;
end $$;

-- Attribute money to the month of the visit, never to the date a price was advertised.
-- v103 reports per organization, so it cannot supply a denominator for a split location.
create function minuta_hot.paid_period(org uuid,loc uuid,staff uuid,first_day date)
returns jsonb language plpgsql stable set search_path='' as $$
declare last_day date:=(first_day+interval '1 month')::date-1; paid bigint; saving bigint;
 hours jsonb; per_hour bigint;
begin
 select coalesce(sum(outcome.amount_rub),0)*100,coalesce(sum(t.base-t.price),0)*100
 into paid,saving
 from public.bookings b join minuta_hot.terms t on t.booking_id=b.id
 join public.booking_outcomes outcome on outcome.booking_id=b.id
 where b.organization_id=org and b.location_id=loc and (staff is null or b.performer_id=staff)
 and b.booking_date between first_day and last_day and b.status<>'cancelled'
 and outcome.visit_status='completed' and outcome.payment_method in ('cash','card','transfer') and outcome.amount_rub>0;
 if not exists(select 1 from public.locations l where l.organization_id=org and l.id<>loc) then
  hours:=public.get_minuta_staff_report_availability(org,first_day,last_day,staff);
  if (hours->>'complete')::boolean and (hours->>'completeness_version')::int>=2
    and (hours->>'available_minutes')::bigint>0 then
   per_hour:=round(paid::numeric*60/(hours->>'available_minutes')::bigint);
  end if;
 end if;
 return jsonb_strip_nulls(jsonb_build_object('revenue',paid,'discount',saving,'perHour',per_hour));
end $$;

create function public.get_minuta_hot_workspace_v1(p_organization uuid,p_location uuid,p_date date,p_service uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 role_name text:=minuta_hot.guard_scope(p_organization,p_location);
 today date:=(statement_timestamp() at time zone 'Europe/Samara')::date;
 selected date:=coalesce(p_date,today); selected_id uuid:=p_service;
 location_name text; cfg jsonb; opts jsonb; hours jsonb; items jsonb; stats jsonb; start_month date:=date_trunc('month',selected)::date;
 staff uuid:=case when role_name='specialist' then auth.uid() end;
begin
 if selected<today-366 or selected>today+366 then raise exception 'invalid';end if;
 select l.name into location_name from public.locations l where l.id=p_location;
 -- A shortcut from the personal calendar must not default to a colleague's service.
 select jsonb_agg(jsonb_build_object('id',s.sid,'name',s.label,'performerId',s.who,'price',s.base*100,
    'duration',s.minutes) order by (s.who=auth.uid()) desc,s.label,s.sid)
 into opts from minuta_hot.catalog(p_organization,p_location) s where role_name<>'specialist' or s.who=auth.uid();
 if selected_id is null then selected_id:=(opts->0->>'id')::uuid;end if;
 if selected_id is not null and not exists(select 1 from jsonb_array_elements(opts) x where x->>'id'=selected_id::text)
 then raise exception 'denied' using errcode='42501';end if;
 select jsonb_build_object('discount',s.discount,'minPrice',s.min_price*100,'lead',s.lead,'afterCancel',s.after_cancel,
 'transfer',s.transfer,'bonuses',false,'revision',s.revision) into cfg from minuta_hot.settings s
 where s.organization_id=p_organization and s.location_id=p_location;
 cfg:=coalesce(cfg,'{"discount":15,"minPrice":0,"lead":30,"afterCancel":false,"transfer":"reprice","bonuses":false,"revision":"00000000-0000-0000-0000-000000000000"}'::jsonb);
 if selected_id is not null and selected <@ minuta_hot.calendar_days() then
  with slots as (
   select x.booking_time as t, (x.booking_date+x.booking_time) at time zone 'Europe/Samara' as instant, c.minutes
   from minuta_hot.catalog(p_organization,p_location) c
   cross join lateral public.get_public_minuta_available_slots_v101(c.slug,p_location,c.sid,selected,selected) x
   where c.sid=selected_id and x.booking_date=selected
  )
  select jsonb_agg(jsonb_build_object('time',to_char(t,'HH24:MI'),'startsAt',instant,
    'endsAt',instant+make_interval(mins=>minutes),'minLead',15,'maxLead',least(10080,floor(extract(epoch from instant-statement_timestamp())/60)::int-1))
    order by instant) into hours from slots where instant>statement_timestamp()+interval '16 minutes';
 end if;
 select jsonb_agg(minuta_hot.describe_offer(h)||jsonb_build_object('name',s.name,'performerId',h.performer_id,
    'state',case when h.state='active' and h.expires_at<=statement_timestamp() then 'expired' else h.state end,
    'lead',round(extract(epoch from h.start_at-h.expires_at)/60)::int,'minLead',15,
    'maxLead',least(10080,floor(extract(epoch from h.start_at-statement_timestamp())/60)::int-1),
    'deadline',to_char(h.expires_at at time zone 'Europe/Samara','DD.MM HH24:MI')) order by h.start_at,h.id)
 into items from minuta_hot.offers h join public.services s on s.id=h.service_id
 where h.organization_id=p_organization and h.location_id=p_location and (role_name<>'specialist' or h.performer_id=auth.uid())
 and ((h.state='active' and h.expires_at>statement_timestamp()) or h.day between start_month and (start_month+interval '1 month')::date-1);
 select jsonb_build_object('period',to_char(start_month,'YYYY-MM'),'published',count(*),
  'booked',count(t.booking_id),'completed',count(t.booking_id) filter(where b.visit_status='completed' and v.status<>'cancelled'))
 into stats from minuta_hot.offers o left join minuta_hot.terms t on t.first_offer=o.id
 left join public.bookings v on v.id=t.booking_id
 left join public.booking_outcomes b on b.booking_id=t.booking_id
 where o.organization_id=p_organization and o.location_id=p_location and (role_name<>'specialist' or o.performer_id=auth.uid())
 and o.day>=start_month and o.day<(start_month+interval '1 month')::date;
 stats:=stats||minuta_hot.paid_period(p_organization,p_location,staff,start_month)||
   jsonb_strip_nulls(jsonb_build_object('previousPerHour',minuta_hot.paid_period(p_organization,p_location,staff,
    (start_month-interval '1 month')::date)->'perHour'));
 return jsonb_build_object('role',role_name,'capabilities',jsonb_build_object('read',true,'publish',true,'edit',true,'remove',true,
   'settings',role_name='owner','stats',true,'waitlist',true,'share',true,'bonuses',false),
   'timeZone','Europe/Samara','today',today,'date',selected,'serviceId',selected_id,'locationId',p_location,
   'services',coalesce(opts,'[]'::jsonb),'locations',jsonb_build_array(jsonb_build_object('id',p_location,'name',location_name)),
   'slots',coalesce(hours,'[]'::jsonb),'offers',coalesce(items,'[]'::jsonb),'settings',cfg,'stats',stats);
end $$;

create function public.write_minuta_hot_window_v1(p_organization uuid,p_location uuid,p_command jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 role_name text:=minuta_hot.guard_scope(p_organization,p_location);
 actor_id uuid:=auth.uid(); rid uuid:=(p_command->>'requestId')::uuid; op text:=p_command->>'action';
 fp bytea:=minuta_hot.digest(jsonb_build_array('pro',actor_id,p_organization,p_location,p_command));
 cfg minuta_hot.settings; h minuta_hot.offers; ack minuta_hot.receipts;
 input jsonb:=p_command->'settings'; item uuid:=(p_command->>'offerId')::uuid;
 mins int; c record; new_rev uuid:=gen_random_uuid(); floor_price int; deadline timestamptz;
 zero constant uuid:='00000000-0000-0000-0000-000000000000'; payload jsonb;
begin
 if rid is null or rid=zero or op is null or op not in ('settings','publish','edit','remove') then raise exception 'invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('hot:'||rid,0));
 select * into ack from minuta_hot.receipts where request_id=rid;
 if found then
  if ack.fingerprint is distinct from fp or ack.actor is distinct from actor_id then raise exception 'request_conflict';end if;
  return ack.result;
 end if;
 perform pg_advisory_xact_lock(hashtextextended('hot-settings:'||p_location,0));
 select * into cfg from minuta_hot.settings where organization_id=p_organization and location_id=p_location;
 if op='settings' then
  if role_name<>'owner' then raise exception 'denied' using errcode='42501';end if;
  if (input->>'revision')::uuid is distinct from coalesce(cfg.revision,zero) then raise exception 'stale';end if;
  if (input->'bonuses') is distinct from 'false'::jsonb or jsonb_typeof(input->'afterCancel') is distinct from 'boolean'
   or not coalesce(input->>'transfer' in ('keep','reprice') and (input->>'minPrice')::integer between 0 and 100000000
   and (input->>'minPrice')::int%100=0 and (input->>'lead')::int between 15 and 10080
   and (input->>'discount')::int between 1 and 99,false) then raise exception 'invalid';end if;
  insert into minuta_hot.settings values(p_organization,p_location,new_rev,(input->>'discount')::int,
   (input->>'minPrice')::int/100,(input->>'lead')::int,(input->>'afterCancel')::boolean,input->>'transfer')
  on conflict (organization_id,location_id) do update set revision=excluded.revision,discount=excluded.discount,
    min_price=excluded.min_price,lead=excluded.lead,after_cancel=excluded.after_cancel,transfer=excluded.transfer;
  item:=p_location;
 else
  if op='publish' then
   if (p_command->>'settingsRevision')::uuid is distinct from coalesce(cfg.revision,zero) then raise exception 'stale';end if;
   if (p_command->>'locationId')::uuid is distinct from p_location then raise exception 'denied';end if;
   h.service_id:=(p_command->>'serviceId')::uuid; h.day:=(p_command->>'date')::date; h.start_time:=(p_command->>'time')::time;
   select * into c from minuta_hot.catalog(p_organization,p_location) s where s.sid=h.service_id;
   if not found then raise exception 'service_unavailable';end if;
   h.performer_id:=c.who;h.duration:=c.minutes;h.base:=c.base;
   h.start_at:=(h.day+h.start_time) at time zone 'Europe/Samara';
   if h.start_at is null or h.start_at is distinct from (p_command->>'startsAt')::timestamptz
      or h.start_at+make_interval(mins=>h.duration) is distinct from (p_command->>'endsAt')::timestamptz
      or extract(second from h.start_time)<>0 then raise exception 'invalid';end if;
  else
   select * into h from minuta_hot.offers where id=item and organization_id=p_organization and location_id=p_location;
   if not found then raise exception 'stale';end if;
  end if;
  perform minuta_hot.guard_scope(p_organization,p_location,h.performer_id);
  perform pg_advisory_xact_lock(hashtextextended(h.performer_id::text||h.day::text,0));
  if op<>'publish' then
   select * into h from minuta_hot.offers where id=item for update;
   if h.revision is distinct from (p_command->>'revision')::uuid or h.state<>'active' then raise exception 'stale';end if;
   if h.expires_at<=clock_timestamp() then raise exception 'hot_expired';end if;
  end if;
  if op='remove' then
   update minuta_hot.offers set state='removed',revision=new_rev where id=item;
  else
   if (p_command->>'base')::int is distinct from h.base*100 then raise exception 'hot_terms_changed';end if;
   mins:=(p_command->>'lead')::int;deadline:=h.start_at-make_interval(mins=>mins);
   if mins is null or mins not between 15 and 10080 or deadline is distinct from (p_command->>'expiresAt')::timestamptz
    or deadline<=clock_timestamp() then raise exception 'hot_expired';end if;
   if (p_command->>'price')::int%100 is distinct from 0 then raise exception 'invalid';end if;
   h.price:=(p_command->>'price')::int/100;
   floor_price:=greatest(1,coalesce(cfg.min_price,0));
   if h.price not between floor_price and h.base-1 then raise exception 'invalid';end if;
   if minuta_hot.require_slot(p_organization,p_location,h.service_id,h.day,h.start_time,h.base,h.duration)
     is distinct from h.performer_id then raise exception 'hot_terms_changed';end if;
   if op='publish' then
    update minuta_hot.offers set state='expired' where state='active' and performer_id=h.performer_id
      and day=h.day and expires_at<=clock_timestamp();
    if exists(select 1 from minuta_hot.offers o where o.performer_id=h.performer_id and o.state='active' and o.day=h.day
       and o.start_at<h.start_at+make_interval(mins=>h.duration) and h.start_at<o.start_at+make_interval(mins=>o.duration))
       then raise exception 'slot_unavailable';end if;
    insert into minuta_hot.offers(organization_id,location_id,performer_id,service_id,day,start_time,duration,
     start_at,expires_at,base,price,transfer,creator,revision)
    values(p_organization,p_location,h.performer_id,h.service_id,h.day,h.start_time,h.duration,h.start_at,deadline,
      h.base,h.price,coalesce(cfg.transfer,'reprice'),actor_id,new_rev) returning id into item;
   else
    update minuta_hot.offers set revision=new_rev,expires_at=deadline,price=h.price where id=item;
   end if;
  end if;
 end if;
 payload:=jsonb_build_object('savedId',item,'revision',new_rev);
 insert into minuta_hot.receipts values(rid,fp,actor_id,item,payload);
 return payload;
end $$;

-- Existing writers can take a free slot normally. That must retire the offer even after a later cancellation.
create function minuta_hot.observe_booking() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and (old.booking_date,old.booking_time,old.service_id,old.performer_id,old.location_id,old.organization_id,
     old.duration_minutes,old.total_price_rub,old.original_price_rub)
   is distinct from (new.booking_date,new.booking_time,new.service_id,new.performer_id,new.location_id,new.organization_id,
     new.duration_minutes,new.total_price_rub,new.original_price_rub)
   and exists(select 1 from minuta_hot.terms z where z.booking_id=old.id)
   and not exists(select 1 from minuta_hot.moving m where m.booking_id=old.id and m.xid=pg_current_xact_id()
    and m.day=new.booking_date and m.start_time=new.booking_time and old.service_id=new.service_id
    and old.location_id=new.location_id and old.organization_id=new.organization_id and old.performer_id=new.performer_id
    and old.duration_minutes=new.duration_minutes and old.original_price_rub=new.original_price_rub) then
    raise exception 'hot_terms_changed';
 end if;
 if new.status<>'cancelled' then
  update minuta_hot.offers h set state=case when h.expires_at>clock_timestamp() then 'taken' else 'expired' end
   where h.performer_id=new.performer_id and h.state='active' and h.day=new.booking_date
   and h.day+h.start_time<new.booking_date+new.booking_time+make_interval(mins=>new.duration_minutes)
   and new.booking_date+new.booking_time<h.day+h.start_time+make_interval(mins=>h.duration);
 end if;
 return new;
end $$;
create trigger minuta_hot_claim after insert or update of booking_date,booking_time,service_id,performer_id,location_id,organization_id,
  status,duration_minutes,total_price_rub,original_price_rub
 on public.bookings for each row execute function minuta_hot.observe_booking();

-- Commit the same amount to the visit, primary line and revision. Never edit a deposit or external instrument.
create function minuta_hot.apply_price(b public.bookings, new_price integer) returns void language plpgsql set search_path='' as $$
declare line public.booking_session_items;
begin
 if b.status not in ('new','confirmed') or coalesce(b.deposit_amount_rub,0)<>0 or coalesce(b.payment_status,'not_required')<>'not_required'
   or exists(select 1 from public.benefit_redemptions r where r.booking_id=b.id and r.status in ('reserved','redeemed'))
   or exists(select 1 from public.loyalty_redemptions r where r.booking_id=b.id)
   or exists(select 1 from public.booking_outcomes r where r.booking_id=b.id)
   then raise exception 'hot_terms_changed';end if;
 select * into strict line from public.booking_session_items where booking_id=b.id for update;
 if line.item_kind<>'primary' or (line.performer_id,line.service_id,line.duration_minutes,line.price_rub)
   is distinct from (b.performer_id,b.service_id,b.duration_minutes,b.total_price_rub) then raise exception 'hot_terms_changed';end if;
 if line.price_rub=new_price then return;end if;
 update public.booking_session_items set price_rub=new_price where id=line.id;
 update public.bookings set total_price_rub=new_price where id=b.id;
 insert into public.booking_session_revisions(booking_id,performer_id,items,total_price_rub,total_duration_minutes,created_at)
 values(b.id,b.performer_id,jsonb_build_array(jsonb_build_object('kind','primary','service_id',b.service_id,
    'title',line.title,'duration_minutes',b.duration_minutes,'price_rub',new_price,'extends_duration',true)),new_price,b.duration_minutes,
    greatest(clock_timestamp(),(select max(r.created_at)+interval '1 microsecond' from public.booking_session_revisions r where r.booking_id=b.id)));
end $$;

create function public.book_minuta_hot_window_v1(
 p_request_id uuid,p_slug text,p_location uuid,p_service uuid,p_date date,p_time time,p_client_name text,p_client_phone text,
 p_comment text,p_offer_id uuid,p_revision uuid,p_expected_price_rub integer,p_expected_duration_minutes integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 fp bytea:=minuta_hot.digest(jsonb_build_array('create',p_slug,p_location,p_service,p_date,p_time,p_client_name,
   p_client_phone,p_comment,p_offer_id,p_revision,p_expected_price_rub,p_expected_duration_minutes));
 h minuta_hot.offers; ack minuta_hot.receipts; v public.bookings; row_ack record; response jsonb;
begin
 if p_request_id is null or p_offer_id is null then raise exception 'invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('hot:'||p_request_id,0));
 perform pg_advisory_xact_lock(hashtextextended('booking-request:'||p_request_id::text,0));
 select * into ack from minuta_hot.receipts where request_id=p_request_id;
 if found then
  if ack.fingerprint is distinct from fp then raise exception 'request_conflict';end if;
  select * into strict v from public.bookings where id=ack.object_id and request_id=p_request_id;
  if (v.booking_date,v.booking_time,v.total_price_rub,v.service_id,v.duration_minutes) is distinct from
    (p_date,p_time,p_expected_price_rub,p_service,p_expected_duration_minutes) then raise exception 'hot_terms_changed';end if;
  return ack.result||jsonb_build_object('manage_token',v.manage_token,'status',v.status);
 end if;
 if exists(select 1 from public.bookings where request_id=p_request_id) then raise exception 'request_conflict';end if;
 select * into h from minuta_hot.offers where id=p_offer_id;
 if not found then raise exception 'hot_removed';end if;
 perform pg_advisory_xact_lock(hashtextextended(h.performer_id::text||h.day::text,0));
 select * into strict h from minuta_hot.offers where id=p_offer_id for update;
 if h.state='taken' then raise exception 'slot_unavailable';end if;
 if h.state='removed' then raise exception 'hot_removed';end if;
 if h.state='expired' or h.expires_at<=clock_timestamp() then raise exception 'hot_expired';end if;
 if (h.revision,h.location_id,h.service_id,h.day,h.start_time,h.duration,h.price) is distinct from
    (p_revision,p_location,p_service,p_date,p_time,p_expected_duration_minutes,p_expected_price_rub)
    or not exists(select 1 from public.organizations o where o.id=h.organization_id and o.public_slug=lower(trim(p_slug)))
    then raise exception 'hot_terms_changed';end if;
 if minuta_hot.require_slot(h.organization_id,p_location,p_service,p_date,p_time,h.base,h.duration) is distinct from h.performer_id
 then raise exception 'hot_terms_changed';end if;
 -- Use the native writer to check membership, public access, calendar, resources and current catalogue price.
 select * into strict row_ack from public.book_minuta_appointment_v3(p_request_id,p_slug,p_location,p_service,
      p_date,p_time,p_client_name,p_client_phone,h.base,h.duration,p_comment);
 if row_ack.result_code is distinct from 'ok' then raise exception 'hot_terms_changed';end if;
 select * into strict v from public.bookings where request_id=p_request_id and manage_token=row_ack.manage_token for update;
 if (v.organization_id,v.location_id,v.performer_id,v.total_price_rub,v.service_id,v.duration_minutes,v.booking_date,v.booking_time)
   is distinct from (h.organization_id,h.location_id,h.performer_id,h.base,h.service_id,h.duration,h.day,h.start_time)
    then raise exception 'hot_terms_changed';end if;
 if h.expires_at<=clock_timestamp() or not exists(select 1 from minuta_hot.offers where id=h.id and state='taken')
 then raise exception 'hot_expired';end if;
 perform minuta_hot.apply_price(v,h.price);
 insert into minuta_hot.terms(booking_id,first_offer,current_offer,transfer,base,price)
 values(v.id,h.id,h.id,h.transfer,h.base,h.price);
 response:=jsonb_build_object('result_code','ok','booking_code',v.booking_code,'request_id',p_request_id,
   'service_id',p_service,'booking_date',p_date,'booking_time',p_time,'duration_minutes',h.duration,
   'original_price_rub',h.base,'total_price_rub',h.price,'status',v.status,'offer_id',h.id,'offer_revision',h.revision);
 insert into minuta_hot.receipts values(p_request_id,fp,null,v.id,response);
 return response||jsonb_build_object('manage_token',v.manage_token);
end $$;

-- Preserve the existing v154 server-only authorization check. A generic price match is insufficient.
create function public.lookup_minuta_hot_booking_v1(p_request_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare existing record; saved jsonb;
begin
 select * into existing from public.lookup_primetime_booking_request_v154(p_request_id);
 if not found or existing.status not in ('new','confirmed') then return null;end if;
 select r.result into saved from minuta_hot.receipts r
 join public.bookings b on b.id=r.object_id and b.request_id=r.request_id
 join minuta_hot.terms t on t.booking_id=b.id
 where r.request_id=p_request_id and b.manage_token=existing.manage_token
 and t.current_offer=t.first_offer and r.result->>'offer_id'=t.first_offer::text
 and r.result->>'offer_revision' is not null and r.result->>'booking_code'=existing.booking_code
 and (r.result->>'booking_date')::date=existing.booking_date and (r.result->>'booking_time')::time=existing.booking_time
 and (r.result->>'original_price_rub')::int=existing.original_price_rub
 and (r.result->>'total_price_rub')::int=existing.total_price_rub
 and (r.result->>'duration_minutes')::int=existing.duration_minutes and (r.result->>'service_id')::uuid=existing.service_id;
 if not found then return null;end if;
 return saved||jsonb_build_object('manage_token',existing.manage_token,'status',existing.status);
end $$;

create function public.quote_minuta_hot_move_v1(p_token uuid,p_date date,p_time time) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 b public.bookings; prev minuta_hot.terms; h minuta_hot.offers;
 target int; transfer_mode text; c record; source_rev text;
begin
 select * into b from public.bookings where manage_token=p_token and status in ('new','confirmed');
 if not found or p_date is null or p_time is null then raise exception 'booking_unavailable';end if;
 select * into prev from minuta_hot.terms where booking_id=b.id;
 select * into h from minuta_hot.offers o where o.organization_id=b.organization_id and o.location_id=b.location_id
   and o.performer_id=b.performer_id and o.service_id=b.service_id and o.day=p_date and o.start_time=p_time
   and o.state='active' and o.expires_at>statement_timestamp();
 if prev.booking_id is null and h.id is null then return null;end if;
 if not (p_date <@ minuta_hot.calendar_days()) then raise exception 'slot_unavailable';end if;
 select * into c from minuta_hot.catalog(b.organization_id,b.location_id) s where s.sid=b.service_id and s.who=b.performer_id;
 if not found or b.duration_minutes is distinct from c.minutes or b.total_price_rub is distinct from coalesce(prev.price,c.base)
  or b.original_price_rub is distinct from coalesce(prev.base,c.base) or b.original_price_rub is distinct from c.base
  or (p_date,p_time)=(b.booking_date,b.booking_time)
  or coalesce(b.deposit_amount_rub,0)>0 or coalesce(b.payment_status,'not_required')<>'not_required'
  or exists(select 1 from public.benefit_redemptions r where r.booking_id=b.id and r.status in ('reserved','redeemed'))
  or exists(select 1 from public.booking_outcomes r where r.booking_id=b.id)
  or exists(select 1 from public.loyalty_redemptions r where r.booking_id=b.id)
  or (select count(*) from public.booking_session_items where booking_id=b.id)<>1
  then raise exception 'hot_terms_changed';end if;
 if h.id is not null and (h.base,h.duration) is distinct from (c.base,c.minutes) then raise exception 'hot_terms_changed';end if;
 if not exists(select 1 from public.get_reschedule_slots_v5(p_token,p_date,p_date) a where a.booking_date=p_date and a.booking_time=p_time)
  then raise exception 'slot_unavailable';end if;
 if h.id is not null and not exists(select 1 from public.get_public_minuta_available_slots_v101(c.slug,h.location_id,h.service_id,p_date,p_date) x
      where x.booking_date=p_date and x.booking_time=p_time) then raise exception 'slot_unavailable';end if;
 transfer_mode:=coalesce(prev.transfer,'reprice');
 target:=coalesce(h.price,case when transfer_mode='keep' then prev.price else c.base end);
 source_rev:=encode(minuta_hot.digest(jsonb_build_array(b.id,b.booking_date,b.booking_time,b.reschedule_count,b.service_id,
    b.total_price_rub,prev.revision,p_date,p_time,h.id,h.revision,c.base,target)),'hex');
 return jsonb_build_object('previous',b.total_price_rub*100,'price',target*100,'delta',(target-b.total_price_rub)*100,
    'serviceId',b.service_id,'base',c.base*100,'duration',c.minutes,'offerId',h.id,'revision',h.revision,
    'sourceRevision',source_rev,'transfer',transfer_mode);
end $$;

-- Bind the receipt to the committed visit, including later changes made outside this RPC.
-- Do not include contact data, notes or the management token in the returned revision.
create function minuta_hot.visit_revision(bid uuid) returns text
language sql stable strict set search_path='' as $$
 select encode(minuta_hot.digest(jsonb_build_array(
    b.id,b.booking_code,b.organization_id,b.location_id,b.performer_id,b.service_id,b.status,
    b.booking_date,b.booking_time,b.reschedule_count,b.duration_minutes,b.original_price_rub,
    b.total_price_rub,b.deposit_amount_rub,b.payment_status,t.revision,t.current_offer,
    (select jsonb_agg(jsonb_build_array(i.position,i.performer_id,i.item_kind,i.service_id,
       i.duration_minutes,i.price_rub,i.extends_duration) order by i.position)
     from public.booking_session_items i where i.booking_id=b.id),
    exists(select from public.booking_outcomes r where r.booking_id=b.id),
    exists(select from public.benefit_redemptions r where r.booking_id=b.id and r.status in ('reserved','redeemed')),
    exists(select from public.loyalty_redemptions r where r.booking_id=b.id)
 )),'hex') from public.bookings b join minuta_hot.terms t on t.booking_id=b.id where b.id=bid
$$;

create function public.lookup_minuta_hot_move_v1(p_token uuid,p_request_id uuid) returns jsonb
language sql stable strict security definer set search_path='' as $$
 select jsonb_build_object('receipt',r.result,'currentRevision',minuta_hot.visit_revision(b.id))
 from minuta_hot.receipts r join public.bookings b on b.id=r.object_id
 where r.request_id=p_request_id and b.manage_token=p_token and r.actor is null
   and r.result->>'request_id'=p_request_id::text and r.result ? 'appliedRevision'
$$;

create function public.move_minuta_hot_window_v1(p_token uuid,p_date date,p_time time,p_request_id uuid,
 p_source_revision text,p_offer_id uuid,p_revision uuid,p_expected_price_rub integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 fp bytea:=minuta_hot.digest(jsonb_build_array('move',p_token,p_date,p_time,p_source_revision,p_offer_id,p_revision,p_expected_price_rub));
 ack minuta_hot.receipts; b public.bookings; h minuta_hot.offers; offer_quote jsonb; code text; payload jsonb;
begin
 if p_request_id is null or p_token is null or p_source_revision is null then raise exception 'invalid';end if;
 perform pg_advisory_xact_lock(hashtextextended('hot:'||p_request_id,0));
 select * into ack from minuta_hot.receipts where request_id=p_request_id;
 if found then
  if ack.fingerprint is distinct from fp then raise exception 'request_conflict';end if;
  perform 1 from public.bookings where id=ack.object_id and manage_token=p_token for update;
  if not found or (ack.result->>'appliedRevision') is null
     or (ack.result->>'appliedRevision') is distinct from minuta_hot.visit_revision(ack.object_id)
     then raise exception 'hot_terms_changed';end if;
  return ack.result;
 end if;
 select * into b from public.bookings where manage_token=p_token;
 if not found then raise exception 'booking_unavailable';end if;
 perform pg_advisory_xact_lock(hashtextextended(b.id::text,7302));
 select * into strict b from public.bookings where manage_token=p_token for update;
 if exists(select 1 from public.client_reschedule_requests where request_id=p_request_id) then raise exception 'request_conflict';end if;
 perform pg_advisory_xact_lock(hashtextextended(b.performer_id::text||p_date::text,0));
 if p_offer_id is not null then
  select * into h from minuta_hot.offers where id=p_offer_id and organization_id=b.organization_id and location_id=b.location_id
   and service_id=b.service_id and performer_id=b.performer_id and day=p_date and start_time=p_time for update;
  if not found or h.state='removed' then raise exception 'hot_removed';end if;
  if h.state='taken' then raise exception 'slot_unavailable';end if;
  if h.expires_at<=clock_timestamp() then raise exception 'hot_expired';end if;
 end if;
 offer_quote:=public.quote_minuta_hot_move_v1(p_token,p_date,p_time);
 if offer_quote is null or (offer_quote->>'sourceRevision') is distinct from p_source_revision or
  (offer_quote->>'offerId')::uuid is distinct from p_offer_id or (offer_quote->>'revision')::uuid is distinct from p_revision
  or (offer_quote->>'price')::int/100 is distinct from p_expected_price_rub then raise exception 'hot_terms_changed';end if;
 insert into minuta_hot.moving values(b.id,pg_current_xact_id(),p_date,p_time);
 code:=public.reschedule_booking_v2(p_token,p_date,p_time,p_request_id);
 if code is distinct from b.booking_code or not exists(select 1 from public.bookings
    where id=b.id and booking_date=p_date and booking_time=p_time and total_price_rub=b.total_price_rub)
   then raise exception 'booking_unavailable';end if;
 if h.id is not null and (h.expires_at<=clock_timestamp() or not exists(select 1 from minuta_hot.offers where id=h.id and state='taken'))
    then raise exception 'hot_expired';end if;
 perform minuta_hot.apply_price(b,p_expected_price_rub);
 delete from minuta_hot.moving where booking_id=b.id;
 update minuta_hot.terms set revision=gen_random_uuid(),price=p_expected_price_rub,current_offer=h.id,
   transfer=coalesce(h.transfer,transfer) where booking_id=b.id;
 if not found then
   insert into minuta_hot.terms(booking_id,first_offer,current_offer,transfer,base,price)
   values(b.id,h.id,h.id,h.transfer,b.original_price_rub,p_expected_price_rub);
 end if;
 payload:=jsonb_build_object('result_code','ok','booking_code',code,'total_price_rub',p_expected_price_rub,
   'original_price_rub',b.original_price_rub,'request_id',p_request_id,'booking_date',p_date,'booking_time',p_time,
   'service_id',b.service_id,'duration_minutes',b.duration_minutes,'offer_id',p_offer_id,'offer_revision',p_revision,
   'sourceRevision',p_source_revision,'appliedRevision',minuta_hot.visit_revision(b.id));
 insert into minuta_hot.receipts values(p_request_id,fp,null,b.id,payload);
 return payload;
end $$;

revoke all on all functions in schema minuta_hot from public,anon,authenticated,service_role;
revoke all on function public.lookup_minuta_hot_move_v1(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.lookup_minuta_hot_move_v1(uuid,uuid) to anon;
revoke all on function public.resolve_minuta_hot_window_v1(text,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.resolve_minuta_hot_window_v1(text,uuid,uuid) to anon,authenticated;
revoke all on function public.lookup_minuta_hot_booking_v1(uuid) from public,anon,authenticated,service_role;
grant execute on function public.lookup_minuta_hot_booking_v1(uuid) to anon;
revoke all on function public.get_minuta_hot_windows_v1(text,uuid,uuid,date,date) from public,anon,authenticated,service_role;
grant execute on function public.get_minuta_hot_windows_v1(text,uuid,uuid,date,date) to anon,authenticated;
revoke all on function public.get_minuta_hot_workspace_v1(uuid,uuid,date,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_minuta_hot_workspace_v1(uuid,uuid,date,uuid) to authenticated;
revoke all on function public.write_minuta_hot_window_v1(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.write_minuta_hot_window_v1(uuid,uuid,jsonb) to authenticated;
revoke all on function public.book_minuta_hot_window_v1(uuid,text,uuid,uuid,date,time,text,text,text,uuid,uuid,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.book_minuta_hot_window_v1(uuid,text,uuid,uuid,date,time,text,text,text,uuid,uuid,integer,integer) to anon,authenticated;
revoke all on function public.quote_minuta_hot_move_v1(uuid,date,time) from public,anon,authenticated,service_role;
grant execute on function public.quote_minuta_hot_move_v1(uuid,date,time) to anon,authenticated;
revoke all on function public.move_minuta_hot_window_v1(uuid,date,time,uuid,text,uuid,uuid,integer) from public,anon,authenticated,service_role;
grant execute on function public.move_minuta_hot_window_v1(uuid,date,time,uuid,text,uuid,uuid,integer) to anon,authenticated;
commit;
