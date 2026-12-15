begin;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
do $$declare p jsonb:='{"p_service":"40000000-0000-0000-0000-000000000001","p_date":"2030-01-01","p_time":"10:00","p_client_name":"Synthetic contact","p_client_phone":"70000000001"}';a jsonb;b jsonb;begin
 a:=public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
 '60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p);
 b:=public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
 '60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p);
 if a is distinct from b then raise exception 'guest replay changed receipt';end if;
 a:=public.get_minuta_booking_guest_v207('10000000-0000-0000-0000-000000000001','50000000-0000-0000-0000-000000000001');
 if a->'guest'->>'name' is distinct from 'Synthetic guest one' then raise exception 'booking recipient not found';end if;
 perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000002','10000000-0000-0000-0000-000000000001',
 '60000000-0000-0000-0000-000000000002','Synthetic guest two','standard',p);
 a:=public.get_minuta_client_guests_v207('10000000-0000-0000-0000-000000000001','70000000001');
 if jsonb_array_length(a->'guests')<>2 or jsonb_array_length(a->'guests'->0->'bookings')<>1
    or jsonb_array_length(a->'guests'->1->'bookings')<>1 then raise exception 'guest histories merged';end if;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
  '60000000-0000-0000-0000-000000000002','Synthetic guest two','standard',p);
  raise exception 'request changed guest';
 exception when raise_exception then if sqlerrm<>'guest_booking_request_conflict' then raise;end if;end;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000002',
  '60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p);
  raise exception 'foreign organization admitted';
 exception when insufficient_privilege then null;end;
 begin
  perform public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000003','10000000-0000-0000-0000-000000000001',
  '60000000-0000-0000-0000-000000000001','Different name','standard',p);
  raise exception 'guest changed after booking insert';
 exception when insufficient_privilege then null;end;
end $$;
do $$declare flow text; p jsonb:='{"p_service":"40000000-0000-0000-0000-000000000001","p_source_booking":"40000000-0000-0000-0000-000000000001","p_source_signature":"snapshot","p_location":"70000000-0000-0000-0000-000000000001","p_date":"2030-01-02","p_time":"11:00","p_client_name":"Synthetic contact","p_client_phone":"70000000001","p_minute_rate":7,"p_duration_minutes":90,"p_expected_price_rub":630,"p_expected_duration_minutes":90,"p_total_price_rub":630,"p_comment":"Synthetic repeat"}';n integer:=10;
begin
 foreach flow in array array['visit','day','day_exception','repeat'] loop
  perform public.book_minuta_guest_v207(('50000000-0000-0000-0000-0000000000'||n)::uuid,
   '10000000-0000-0000-0000-000000000001','60000000-0000-0000-0000-000000000001','Synthetic guest one',flow,p);
  n:=n+1;
 end loop;
end $$;
reset role;
do $$begin
 if (select count(*) from bookings)<>6 or (select count(*) from guest_booking_requests_v207)<>6 then raise exception 'duplicate or non-atomic guest write';end if;
 if (select arguments from synthetic_guest_writer_calls where flow='visit') is distinct from '["10000000-0000-0000-0000-000000000001","70000000-0000-0000-0000-000000000001",7,90]'::jsonb then raise exception 'visit terms changed';end if;
 if (select count(*) from synthetic_guest_writer_calls where flow in ('day','day_exception') and arguments='["10000000-0000-0000-0000-000000000001","70000000-0000-0000-0000-000000000001",630,90]'::jsonb)<>2 then raise exception 'day price and duration changed';end if;
 if (select arguments from synthetic_guest_writer_calls where flow='repeat') is distinct from '["40000000-0000-0000-0000-000000000001","snapshot",630,"Synthetic repeat"]'::jsonb then raise exception 'repeat snapshot changed';end if;
 if has_table_privilege('authenticated','public.client_guests_v207','select') then raise exception 'guest direct read admitted';end if;
end $$;
-- Preserve the existing deletion of a future booking. Its guest profile and
-- immutable request receipt remain; only the deleted booking's link disappears.
delete from public.bookings where id='50000000-0000-0000-0000-000000000002';
do $$begin
 if exists(select 1 from public.guest_bookings_v207 where booking_id='50000000-0000-0000-0000-000000000002')
  or (select count(*) from public.guest_bookings_v207)<>5
  or (select count(*) from public.client_guests_v207)<>2
  or (select count(*) from public.guest_booking_requests_v207)<>6 then raise exception 'guest link changed normal booking deletion or lost another history';end if;
end $$;
rollback;
\echo Guest separate histories, exact retry, scope and atomic rollback checks PASS
