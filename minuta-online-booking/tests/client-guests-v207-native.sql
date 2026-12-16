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
 perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000002','Synthetic guest two','standard',p);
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
 if (select arguments from synthetic_guest_writer_calls where flow='visit') is distinct from '["10000000-0000-0000-000000000001","70000000-0000-0000-0000-000000000001",7,90]'::jsonb then raise exception 'visit terms changed';end if;
 if (select count(*) from synthetic_guest_writer_calls where flow in ('day','day_exception') and arguments='["10000000-0000-0000-0000-000000000001","70000000-0000-0000-0000-000000000001",630,90]'::jsonb)<>2 then raise exception 'day price and duration changed';end if;
 if (select arguments from synthetic_guest_writer_calls where flow='repeat') is distinct from '["40000000-0000-0000-0000-000000000001","snapshot",630,"Synthetic repeat"]'::jsonb then raise exception 'repeat snapshot changed';end if;
 if has_table_privilege('authenticated','public.client_guests_v207','select') then raise exception 'guest direct read admitted';end if;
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
select public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000002','Synthetic guest two','standard',
 '{"p_service":"40000000-0000-0000-0000-000000000001","p_date":"2030-01-01","p_time":"11:00","p_client_name":"Synthetic contact","p_client_phone":"70000000001"}'::jsonb);
reset role;
do $$begin
 if exists(select from public.guest_bookings_v207 where booking_id='50000000-0000-0000-0000-000000000002') or exists(select from public.bookings where id='50000000-0000-0000-0000-000000000002')
  or (select count(*) from public.guest_bookings_v207)<>6 or (select count(*) from public.client_guests_v207)<>2 or (select count(*) from public.guest_booking_requests_v207)<>7 then raise exception 'guest deletion or receipt retention failed';end if;
 if not exists(select from public.message_conversations_v162 where primary_booking_id is null and deleted_booking_id='50000000-0000-0000-0000-000000000002' and state='closed' and closed_at is not null)
  or not exists(select from public.message_participants_v162 where booking_id is null and deleted_booking_id='50000000-0000-0000-0000-000000000002' and not active and left_at is not null) then raise exception 'v184 immutable dialogue history lost';end if;
 if exists(select from public.bookings where client_account_id is not null) or (select count(*) from public.client_accounts)<>1 then raise exception 'v155 changed after deletion or retry';end if;
end $$;
rollback;
\echo Guest CRM contact, real v155 NULL, replay, scope, old flows and v184 checks PASS
