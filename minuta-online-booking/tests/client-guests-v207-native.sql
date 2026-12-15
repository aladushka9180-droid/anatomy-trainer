begin;
set local role authenticated;
set local request.jwt.claim.sub='00000000-0000-0000-0000-000000000001';
do $$declare p jsonb:='{"p_service":"40000000-0000-0000-0000-000000000001","p_date":"2030-01-01","p_time":"10:00","p_client_name":"Synthetic contact","p_client_phone":"70000000001"}';a jsonb;b jsonb;begin
 a:=public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
 '60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p);
 b:=public.book_minuta_guest_v207('50000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001',
 '60000000-0000-0000-0000-000000000001','Synthetic guest one','standard',p);
 if a is distinct from b then raise exception 'guest replay changed receipt';end if;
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
reset role;
do $$begin
 if (select count(*) from bookings)<>2 or (select count(*) from guest_booking_requests_v207)<>2 then raise exception 'duplicate or non-atomic guest write';end if;
 if has_table_privilege('authenticated','public.client_guests_v207','select') then raise exception 'guest direct read admitted';end if;
end $$;
rollback;
\echo Guest separate histories, exact retry, scope and atomic rollback checks PASS
