-- Extend only the disposable v209 fixture. Existing writers are synthetic ports.
create table public.client_accounts(id uuid primary key,normalized_phone text unique);
insert into public.client_accounts values('30000000-0000-0000-0000-000000000001','70000000001');
create table public.bookings(id uuid primary key,request_id uuid unique,performer_id uuid,organization_id uuid,
 client_account_id uuid,client_name text,client_phone text,booking_date date,booking_time time,status text,service_id uuid);
create function public.normalize_client_phone(text) returns text language sql immutable as $$select regexp_replace($1,'[^0-9]','','g')$$;
-- The isolated workflow installs the ACTUAL v155 INSERT/UPDATE trigger on this
-- table. Even the pre-existing same-phone identity below must never auto-bind.
create table public.message_conversations_v162(primary_booking_id uuid,deleted_booking_id uuid,
 state text,conversation_kind text,closed_at timestamptz);
create table public.message_participants_v162(booking_id uuid,deleted_booking_id uuid,active boolean,left_at timestamptz);
-- Empty CRM dependencies for the exact v134 rename RPC. Full constraints and
-- source permissions are separately exercised on the restored database.
create table public.organization_imported_clients(organization_id uuid,normalized_phone text,client_name text,display_phone text,updated_at timestamptz);
create table public.organization_imported_booking_history(organization_id uuid,normalized_phone text,client_name text,display_phone text);
create table public.organization_client_profiles(organization_id uuid,normalized_phone text,updated_at timestamptz,updated_by uuid);
create table public.client_field_values(organization_id uuid,client_phone text,updated_at timestamptz,updated_by uuid);
create table public.client_record_entries(organization_id uuid,client_phone text);
create table public.client_result_series(organization_id uuid,client_phone text);
create table public.client_notes(performer_id uuid,client_phone text);
create table public.client_avatars(performer_id uuid,client_phone text,updated_at timestamptz);
create function public.provider_book_appointment(uuid,uuid,date,time,text,text) returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.bookings%rowtype;begin
 insert into public.bookings values($1,$1,auth.uid(),'10000000-0000-0000-0000-000000000001',
 '30000000-0000-0000-0000-000000000001',$5,
 case when $2='40000000-0000-0000-0000-000000000009'::uuid then '70000000002' else $6 end,
 $3,$4,'new',$2) returning * into b;
 return jsonb_build_object('booking_id',b.id,'booking_code','SYNTHETIC','request_id',$1);
end $$;
create table public.synthetic_guest_writer_calls(flow text,arguments jsonb);
create function public.create_provider_visit_v198(uuid,uuid,uuid,uuid,date,time,text,text,integer,integer) returns jsonb language plpgsql as $$
begin
 insert into public.synthetic_guest_writer_calls values('visit',jsonb_build_array($2,$3,$9,$10));
 return public.provider_book_appointment($1,$4,$5,$6,$7,$8);
end $$;
create function public.book_minuta_provider_day_v192(uuid,uuid,uuid,uuid,date,time,text,text,integer,integer) returns jsonb language plpgsql as $$
begin
 insert into public.synthetic_guest_writer_calls values('day',jsonb_build_array($1,$2,$9,$10));
 return public.provider_book_appointment($3,$4,$5,$6,$7,$8);
end $$;
create function public.book_minuta_day_exception_v192(uuid,uuid,uuid,uuid,date,time,text,text,integer,integer) returns jsonb language plpgsql as $$
begin
 insert into public.synthetic_guest_writer_calls values('day_exception',jsonb_build_array($1,$2,$9,$10));
 return public.provider_book_appointment($3,$4,$5,$6,$7,$8);
end $$;
create function public.provider_repeat_appointment_v164(uuid,uuid,text,date,time,text,text,integer,text) returns jsonb language plpgsql as $$
begin
 insert into public.synthetic_guest_writer_calls values('repeat',jsonb_build_array($2,$3,$8,$9));
 return public.provider_book_appointment($1,$2,$4,$5,$6,$7);
end $$;

