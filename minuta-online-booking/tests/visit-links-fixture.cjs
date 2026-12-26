'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {randomUUID:uuid}=require('node:crypto');
async function setup(db,read,org,a,b,owner,worker,day){
  const v54=read('supabase-migration-v54.sql'), v65=read('supabase-migration-v65.sql');
  const actual=(s,name)=>s.slice(s.indexOf('create or replace function public.'+name+'('),s.indexOf('$$;',s.indexOf('create or replace function public.'+name+'('))+3);
  const admin=uuid(),c=uuid(),d=uuid(),f=uuid(),g1=uuid(),g2=uuid(),outside=uuid(),wrong=uuid();
  await db.exec(`
    create role anon;create role authenticated;create role service_role;
    create schema auth;create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('qa.actor',true),'')::uuid $$;
    create table organizations(id uuid primary key,status text);
    create table organization_memberships(organization_id uuid,user_id uuid,role text,active boolean);
    create table bookings(id uuid primary key,organization_id uuid,performer_id uuid,client_name text,client_phone text,client_account_id uuid,booking_date date,booking_time time,status text,service_id uuid,total_price_rub integer,original_price_rub integer);
    create table services(id uuid primary key,name text,price_rub integer);
    create table booking_outcomes(booking_id uuid primary key,visit_status text,calculated_amount_rub integer,amount_rub integer);
    create table performer_profiles(id uuid primary key,display_name text);
    insert into organizations values('${org}','active'),('${outside}','active');
    insert into organization_memberships values('${org}','${owner}','owner',true),('${org}','${worker}','specialist',true),('${org}','${admin}','admin',true);
    insert into performer_profiles values('${owner}','Анна · пример'),('${worker}','Мария · пример');
    insert into services values('${owner}','Сеанс А',2500),('${worker}','Сеанс Б',1000);
    insert into bookings(id,organization_id,performer_id,client_name,client_phone,booking_date,booking_time,status,service_id,total_price_rub)
    values ${[a,b,c,d,f,wrong].map((id,n)=>"('"+id+"','"+(id===wrong?outside:org)+"','"+(n%2?worker:owner)+"','Пример','"+(n%2?'8 (000) 000-00-01':'70000000001')+"','"+day+"','"+(13+n)+":00','confirmed','"+(n%2?worker:owner)+"',"+(n%2?1000:2500)+")").join(',')};
    insert into booking_outcomes values('${b}','completed',1200,900);
    ${actual(v54,'normalize_client_phone')}
    ${actual(v65,'has_organization_role')}`);
  const v207=read('supabase-migration-v207-client-guests.sql');
  await db.exec(v207.slice(v207.indexOf('create table public.client_guests_v207'),v207.indexOf('create table public.guest_booking_requests_v207')));
  await db.exec(`insert into client_guests_v207(id,organization_id,booker_phone,name) values('${g1}','${org}','70000000001','Гость А'),('${g2}','${org}','70000000001','Гость Б');
    insert into guest_bookings_v207 values('${c}','${org}','${g1}'),('${d}','${org}','${g2}'),('${f}','${org}','${g1}');`);
  return {admin,c,d,f,wrong};
}
module.exports=setup;
