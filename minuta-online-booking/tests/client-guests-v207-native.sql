begin;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';

do $$declare
 p jsonb:='{"p_service":"40000000-0000-0000-0000-000000000001","p_date":"2030-01-01","p_time":"10:00","p_client_name":"Synthetic contact","p_client_phone":"+7 (000) 000-00-01"}';
 first_params jsonb:=p;a jsonb;b jsonb;
begin
 a:=public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p);
 b:=public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p);
 if a is distinct from b then raise exception 'guest replay changed receipt';end if;
 a:=public.get_minuta_booking_guest_v207('10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001');
 if a->'guest'->>'name' is distinct from 'Synthetic guest one' then raise exception 'booking recipient not found';end if;
 p:=p||'{"p_time":"11:00","p_client_phone":"70000000001"}'::jsonb;
 b:=public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000002','Synthetic guest two','standard',p);
 perform set_config('qa207.deleted_receipt',b::text,true);
 p:=p||'{"p_time":"12:00","p_client_phone":"7 000 000 00 01"}'::jsonb;
 perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p);
 a:=public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','+7 (000) 000-00-01');
 if jsonb_array_length(a->'guests')<>2 or jsonb_array_length(a->'guests'->0->'bookings')<>2 or jsonb_array_length(a->'guests'->1->'bookings')<>1 then raise exception 'guest histories merged';end if;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000002','Synthetic guest two','standard',first_params);
  raise exception 'request changed guest';
 exception when raise_exception then if sqlerrm<>'guest_booking_request_conflict' then raise;end if;end;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000009','10000000-0000-0000-0000-000000000002','60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p);
  raise exception 'foreign organization admitted';
 exception when insufficient_privilege then null;end;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000009','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','Different name','standard',p);
  raise exception 'guest changed after booking insert';
 exception when insufficient_privilege then null;end;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000009','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p||'{"p_client_phone":"70000000002"}'::jsonb);
  raise exception 'guest moved to another CRM contact';
 exception when insufficient_privilege then null;end;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000009','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000009','Invalid contact','standard',p||'{"p_client_phone":"0000000000"}'::jsonb);
  raise exception 'invalid actual CRM contact admitted';
 exception when insufficient_privilege then null;end;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000009','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000009','Mismatched writer','standard',p||'{"p_service":"40000000-0000-0000-0000-000000000009"}'::jsonb);
  raise exception 'writer changed the locked CRM contact';
 exception when insufficient_privilege then null;end;
end $$;

do $$declare flow text; p jsonb:='{"p_service":"40000000-0000-0000-0000-000000000001","p_source_booking":"40000000-0000-0000-0000-000000000001","p_source_signature":"snapshot","p_location":"70000000-0000-0000-0000-000000000001","p_date":"2030-01-02","p_time":"11:00","p_client_name":"Synthetic contact","p_client_phone":"70000000001","p_minute_rate":7,"p_duration_minutes":90,"p_expected_price_rub":630,"p_expected_duration_minutes":90,"p_total_price_rub":630,"p_comment":"Synthetic repeat"}';n integer:=10;
begin
 foreach flow in array array['visit','day','day_exception','repeat'] loop
  perform public.book_minuta_guest_v207(('50000000-0000-0000-0000-0000000000'||n)::uuid,'10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','Synthetic guest one',flow,p);n:=n+1;
 end loop;
end $$;
reset role;

do $$begin
 if (select count(*) from bookings)<>7 or (select count(*) from guest_booking_requests_v207)<>7 then raise exception 'duplicate or non-atomic guest write';end if;
 if exists(select from public.bookings where client_account_id is not null or status<>'new') then raise exception 'v155 identity or original booking status changed';end if;
 if (select count(*) from public.client_accounts)<>1 then raise exception 'guest created global identity';end if;
 if exists(select from public.client_guests_v207 where booker_phone<>'70000000001') then raise exception 'actual contact normalization lost';end if;
 if (select arguments from synthetic_guest_writer_calls where flow='visit') is distinct from '["10000000-0000-0000-0000-000000000001","70000000-0000-0000-0000-000000000001",7,90]'::jsonb then raise exception 'visit terms changed';end if;
 if (select count(*) from synthetic_guest_writer_calls where flow in ('day','day_exception') and arguments='["10000000-0000-0000-0000-000000000001","70000000-0000-0000-0000-000000000001",630,90]'::jsonb)<>2 then raise exception 'day price and duration changed';end if;
 if (select arguments from synthetic_guest_writer_calls where flow='repeat') is distinct from '["40000000-0000-0000-0000-000000000001","snapshot",630,"Synthetic repeat"]'::jsonb then raise exception 'repeat snapshot changed';end if;
 if has_table_privilege('authenticated','public.client_guests_v207','select') then raise exception 'guest direct read admitted';end if;
 if has_table_privilege('authenticated','public.guest_crm_source_v207','select') then raise exception 'CRM source snapshot exposed';end if;
end $$;
-- Legitimate CRM access for another contact/specialist/org must not expose the
-- first contact's guest list. Fixture rows also run the real v155 NULL trigger.
insert into public.bookings(id,request_id,performer_id,organization_id,client_account_id,client_phone,booking_date,booking_time,status)
 values
 ('50000000-0000-0000-0000-000000000020','50000000-0000-0000-0000-000000000020','00000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','70000000002','2030-01-03','10:00','new'),
 ('50000000-0000-0000-0000-000000000021','50000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','70000000001','2030-01-03','11:00','new'),
 ('50000000-0000-0000-0000-000000000022','50000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000002','30000000-0000-0000-0000-000000000001','70000000001','2030-01-03','12:00','new');
set local role authenticated;
do $$begin
 if jsonb_array_length(public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','70000000002')->'guests')<>0 then raise exception 'another CRM contact saw guest history';end if;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
do $$begin
 if jsonb_array_length(public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','70000000001')->'guests')<>0 then raise exception 'specialist saw another performer guest history';end if;
 begin perform public.get_minuta_booking_guest_v207('10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001');raise exception 'foreign booking recipient exposed';exception when insufficient_privilege then null;end;
 begin perform public.provider_delete_booking('50000000-0000-0000-0000-000000000002');raise exception 'v184 ownership weakened';exception when insufficient_privilege then null;end;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',
   '{"p_service":"40000000-0000-0000-0000-000000000001","p_date":"2030-01-01","p_time":"10:00","p_client_name":"Synthetic contact","p_client_phone":"+7 (000) 000-00-01"}'::jsonb);
  raise exception 'another actor replayed guest request';
 exception when raise_exception then if sqlerrm<>'guest_booking_request_conflict' then raise;end if;end;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
do $$begin
 if jsonb_array_length(public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000002','70000000001')->'guests')<>0 then raise exception 'foreign organization saw same-phone guests';end if;
end $$;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
reset role;
-- Actual v184 deletion must preserve dialogue history, guest profile and receipt.
insert into public.message_conversations_v162(primary_booking_id,state,conversation_kind) values('50000000-0000-0000-0000-000000000002','open','client');
insert into public.message_participants_v162(booking_id,active) values('50000000-0000-0000-0000-000000000002',true);
set local role authenticated;
do $$begin
 if public.provider_delete_booking('50000000-0000-0000-0000-000000000002') is distinct from 'deleted' then raise exception 'v184 deletion failed';end if;
end $$;
-- Exact retry after explicit deletion returns the saved receipt without creation.
do $$declare receipt jsonb;begin
 receipt:=public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000002','Synthetic guest two','standard',
  '{"p_service":"40000000-0000-0000-0000-000000000001","p_date":"2030-01-01","p_time":"11:00","p_client_name":"Synthetic contact","p_client_phone":"70000000001"}'::jsonb);
 if receipt is distinct from current_setting('qa207.deleted_receipt')::jsonb then raise exception 'deleted booking receipt changed';end if;
end $$;
reset role;
do $$begin
 if exists(select from public.guest_bookings_v207 where booking_id='50000000-0000-0000-0000-000000000002') or exists(select from public.bookings where id='50000000-0000-0000-0000-000000000002')
  or (select count(*) from public.guest_bookings_v207)<>6 or (select count(*) from public.client_guests_v207)<>2 or (select count(*) from public.guest_booking_requests_v207)<>7 then raise exception 'guest deletion or receipt retention failed';end if;
 if not exists(select from public.message_conversations_v162 where primary_booking_id is null and deleted_booking_id='50000000-0000-0000-0000-000000000002' and state='closed' and closed_at is not null)
  or not exists(select from public.message_participants_v162 where booking_id is null and deleted_booking_id='50000000-0000-0000-0000-000000000002' and not active and left_at is not null) then raise exception 'v184 immutable dialogue history lost';end if;
 if exists(select from public.bookings where client_account_id is not null) or (select count(*) from public.client_accounts)<>1 then raise exception 'v155 changed after deletion or retry';end if;
end $$;
-- The actual v134 rename moves the entire CRM contact, including the profile
-- whose last booking was deleted. It never changes global client identity.
set local role authenticated;
select set_config('qa207.before_rename',public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','70000000001')::text,true);
select public.save_minuta_client_identity_v134('10000000-0000-0000-0000-000000000001','+7 (000) 000-00-01','Renamed contact','70000000003');
do $$begin
 if public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','70000000003') is distinct from current_setting('qa207.before_rename')::jsonb then raise exception 'CRM rename lost guest IDs or history';end if;
 begin perform public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','70000000001');raise exception 'old contact remained readable';exception when insufficient_privilege then null;end;
 if public.get_minuta_booking_guest_v207('10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001')->'guest'->>'name' is distinct from 'Synthetic guest one' then raise exception 'renamed booking guest lost';end if;
end $$;
reset role;
-- Guest-only metadata at the target phone is not an implicit merge permission.
savepoint target_metadata;
insert into public.client_guests_v207(id,organization_id,booker_phone,name) values('60000000-0000-0000-0000-000000000009','10000000-0000-0000-0000-000000000001','70000000005','Retained other guest');
set local role authenticated;
do $$begin
 begin perform public.save_minuta_client_identity_v134('10000000-0000-0000-0000-000000000001','70000000003','Renamed contact','70000000005');raise exception 'guest-only CRM contacts merged';exception when unique_violation then null;end;
 if public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','70000000003') is distinct from current_setting('qa207.before_rename')::jsonb then raise exception 'rejected rename changed history';end if;
end $$;
rollback to target_metadata;
-- A direct reassignment is not the whole-contact v134 rename. Stale links
-- must not expose another contact's guest or make it visible to a specialist.
savepoint stale_phone;
update public.bookings set client_phone='70000000004',performer_id='00000000-0000-0000-0000-000000000002' where id='50000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000002';
do $$begin
 if jsonb_array_length(public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','70000000003')->'guests')<>0 then raise exception 'stale phone granted specialist visibility';end if;
 if public.get_minuta_booking_guest_v207('10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001')->'guest' is distinct from 'null'::jsonb then raise exception 'stale phone exposed booking guest';end if;
 if jsonb_array_length(public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','70000000004')->'guests')<>0 then raise exception 'another contact inherited guest';end if;
end $$;
rollback to stale_phone;
savepoint stale_org;
update public.bookings set organization_id='10000000-0000-0000-0000-000000000002',performer_id='00000000-0000-0000-0000-000000000003' where id='50000000-0000-0000-0000-000000000001';
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000003';
do $$begin
 if public.get_minuta_booking_guest_v207('10000000-0000-0000-0000-000000000002','50000000-0000-0000-0000-000000000001')->'guest' is distinct from 'null'::jsonb then raise exception 'stale organization exposed guest';end if;
 if jsonb_array_length(public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000002','70000000003')->'guests')<>0 then raise exception 'foreign organization inherited profile';end if;
end $$;
rollback to stale_org;
do $$begin
 if exists(select from public.bookings where client_account_id is not null) or (select count(*) from public.client_accounts)<>1
  or (select normalized_phone from public.client_accounts limit 1)<>'70000000001' then raise exception 'CRM rename changed global identity';end if;
end $$;
rollback;
\echo Guest CRM contact, v155 NULL, v134 rename, scope, old flows and v184 checks PASS
