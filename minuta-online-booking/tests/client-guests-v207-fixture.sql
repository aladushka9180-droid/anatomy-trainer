-- Extend only the disposable v209 fixture. Existing writers are synthetic ports.
create table public.client_accounts(id uuid primary key,normalized_phone text unique);
insert into public.client_accounts values('30000000-0000-0000-0000-000000000001','70000000001');
create table public.bookings(id uuid primary key,request_id uuid unique,performer_id uuid,organization_id uuid,
 client_account_id uuid,client_name text,client_phone text,booking_date date,booking_time time,status text,service_id uuid);
create function public.normalize_client_phone(text) returns text language sql immutable as $$select regexp_replace($1,'[^0-9]','','g')$$;
create function public.provider_book_appointment(uuid,uuid,date,time,text,text) returns jsonb language plpgsql as $$
declare b public.bookings%rowtype;begin
 insert into public.bookings values($1,$1,auth.uid(),'10000000-0000-0000-0000-000000000001',
 '30000000-0000-0000-0000-000000000001',$5,$6,$3,$4,'confirmed',$2) returning * into b;
 return jsonb_build_object('booking_id',b.id,'booking_code','SYNTHETIC','request_id',$1);
end $$;
