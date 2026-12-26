import assert from 'node:assert/strict';

// Uses the existing stock fixture in a fresh in-memory database, with the real v106/v129 payment path.
export async function testRecovery({run,val,read,org,loc,owner,svc,book}){
  await run(`
    alter table bookings add column booking_date date, add column booking_time time,
      add column payment_status text default 'not_required', add column deposit_amount_rub integer default 0;
    alter table booking_outcomes add column performer_id uuid,add column payment_method text,
      add column amount_rub int,add column actual_duration_minutes int,add column calculated_amount_rub int,
      add column completion_source text,add column updated_at timestamptz;
    alter table services add column duration_minutes integer default 30;
    alter table locations add column active boolean default true, add column is_primary boolean default true,
      add column timezone text default 'Europe/Samara';
    create table payments(id uuid primary key,booking_id uuid,status text);
    create table booking_events(id bigint generated always as identity primary key,booking_id uuid,
      organization_id uuid,performer_id uuid,actor_user_id uuid,actor_role text,event_type text,booking_date date,
      delta_received_rub int,delta_completed_rub int,delta_duration_minutes int);
    create function fixture_event() returns trigger language plpgsql set search_path=public as $$
    begin
      insert into booking_events(booking_id,organization_id,performer_id,actor_user_id,actor_role,event_type,
        booking_date,delta_received_rub,delta_completed_rub,delta_duration_minutes)
      select id,organization_id,performer_id,auth.uid(),'owner','visit_completed',booking_date,
        new.amount_rub,new.calculated_amount_rub,duration_minutes from bookings where id=new.booking_id;
      return new;
    end $$;
    create trigger fixture_event after insert on booking_outcomes for each row execute function fixture_event();
    create table notification_outbox(id int);
    create table payment_provider_attempts(id uuid primary key,organization_id uuid,booking_id uuid,captured_amount_minor bigint);
    create function public.has_organization_role(uuid,text[]) returns boolean language sql stable security definer as
      $$select exists(select from public.organization_memberships where organization_id=$1 and user_id=auth.uid() and active and role=any($2))$$;
    insert into bookings(id,organization_id,location_id,service_id,performer_id,status,booking_policy_snapshot,
      client_phone,duration_minutes,booking_date,booking_time,total_price_rub,original_price_rub)
    select md5(i::text)::uuid,${org},${loc},${svc},${owner},'confirmed','{}','123',30,
      date '2024-01-01'+i, time '11:00',case when i=49 then 900 else 3000 end,3000 from generate_series(1,49)i;
    update bookings set client_phone='0000000000',booking_date='2024-02-01' where id=${book};
  `);
  const integration=read('supabase-migration-v142.sql').split('\n');
  await run(`create function extensions.gen_random_uuid() returns uuid language sql as $$select pg_catalog.gen_random_uuid()$$;
    create table integration_webhook_outbox_v142(id int);
    create table integration_webhook_subscriptions_v142(connection_id uuid,organization_id uuid,enabled boolean,event_types text[]);
    create table integration_connections_v142(id uuid,enabled boolean);
    ${integration.slice(69,75).join('\n')}
    ${integration.slice(381,408).join('\n')}
    ${integration.slice(648,698).join('\n')}`);
  await run(read('supabase-migration-v129.sql'));
  const v=read('supabase-migration-v106.sql');
  await run(v.slice(v.indexOf('create or replace function public.save_minuta_booking_outcome_v106('),
    v.indexOf('revoke all on function public.save_minuta_booking_outcome_v106')));
  await run(read('supabase/migrations/20261017225107_statistics_income_result.sql'));
  await run(`select public.set_minuta_finance_enabled_v129(${org},true)`);
  const migrate=read('scripts/visit-stock-defer.sql'),recover=read('scripts/visit-stock-recover.sql');
  const digest=await val(`encode(sha256(convert_to(string_agg(concat_ws('|',id,organization_id,performer_id,location_id,service_id,to_char(booking_date,'YYYYMMDD'),booking_time,duration_minutes,total_price_rub),';' order by id),'UTF8')),'hex') from bookings where id<>${book}`);
  await run(`set eldion.approved_visit_start='2024-01-01'; set eldion.approved_visit_end='2024-03-01';
    set eldion.approved_visit_count='49'; set eldion.approved_visit_rub='144900'; set eldion.approved_visit_digest='${digest}'`);
  await run('begin;'+migrate);
  await run("update bookings set booking_time='12:00' where id=md5('1')::uuid");
  await assert.rejects(run(recover),/approved_visit_set_changed/);
  await run('rollback; begin;'+migrate);
  await run(`create function fail_one() returns trigger language plpgsql as $$
    begin if (select count(*) from public.financial_transactions)>20 then raise exception 'fixture_midpoint'; end if; return new;end $$;
    create trigger fail_one before insert on financial_transactions for each row execute function fail_one();`);
  await assert.rejects(run(recover),/fixture_midpoint/);
  await run('rollback');
  assert.equal(await val('count(*)::int from financial_transactions'),0);
  assert.equal(await val('count(*)::int from booking_outcomes'),0);
  assert.equal(await val("count(*)::int from financial_accounts where account_type='bank'"),0);
  for (const [statement,reason] of [
    ['insert into public.notification_outbox values(1)',/unexpected_table_change/],
    ['insert into public.integration_webhook_outbox_v142 values(1)',/unexpected_table_change/],
    ["update public.integration_booking_revisions_v142 set revision=gen_random_uuid() where booking_id="+book,/unexpected_table_change/],
    ["update public.integration_booking_revisions_v142 set updated_at='2001-01-01' where booking_id=new.source_id",/unexpected_visit_revision/],
    ["update public.bookings set client_phone='321' where id="+book,/unexpected_table_change/],
    ["update public.booking_events set actor_user_id=null",/unexpected_visit_audit/],
    ["update public.financial_accounts set name='Drift' where account_type='receivable'",/unexpected_append/]
  ]) {
    await run('begin;'+migrate);
    await run(`create function unintended_delta() returns trigger language plpgsql as $$
      begin ${statement}; return new; end $$;
      create trigger unintended_delta after insert on financial_transactions
        for each row execute function unintended_delta();`);
    await assert.rejects(run(recover),reason,statement);
    await run('rollback');
  }
  await run('begin;'+migrate+recover+recover);
  await run("update booking_outcomes set completion_source='auto',amount_rub=1");
  assert.equal(await val("sum(amount_rub)::int from booking_outcomes where completion_source='manual'"),144900);
  assert.equal(await val('count(*)::int from financial_transactions'),49);
  assert.equal(await val('count(*)::int from financial_postings'),98);
  assert.equal(await val("count(*)::int from inventory_audit_log where action='visit_stock_pending'"),49);
  assert.equal(await val("count(*)::int from inventory_movements"),0);
  assert.equal(await val("count(*)::int from financial_accounts where account_type='bank'"),1);
  await run('rollback');
  assert.equal(await val("count(*)::int from booking_outcomes"),0);
  console.log('PASS 49 visits, 144900 RUB, 98 postings, date drift, atomic failure, double replay, automatic retry and rollback');
}
