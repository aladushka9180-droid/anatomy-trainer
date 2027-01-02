with expected(id,ns,name,argv) as (
 values ('00','auth','uid',''),
        ('01','public','book_minuta_appointment','uuid,text,uuid,uuid,date,time without time zone,text,text'),
        ('02','public','book_minuta_appointment_v2','uuid,text,uuid,uuid,date,time without time zone,text,text,integer,integer'),
        ('03','public','book_minuta_appointment_v3','uuid,text,uuid,uuid,date,time without time zone,text,text,integer,integer,text'),
        ('04','public','get_minuta_schedule_role','uuid'),
        ('05','public','get_minuta_staff_report_availability','uuid,date,date,uuid'),
        ('06','public','get_public_minuta_available_slots_v101','text,uuid,uuid,date,date'),
        ('07','public','get_reschedule_slots_v5','uuid,date,date'),
        ('08','public','lookup_primetime_booking_request_v154','uuid'),
        ('09','public','reschedule_booking_v2','uuid,date,time without time zone'),
        ('09','public','reschedule_booking_v2','uuid,date,time without time zone,uuid'),
        ('10','public','resolve_minuta_booking_policy','uuid,uuid,uuid'),
        ('11','public','client_visit_v236','uuid,uuid[],date,time without time zone,text')
), resolved as (
 select id,ns,name,
  count(*) expected,
  count(pg_catalog.to_regprocedure(ns||'.'||name||'('||argv||')')) found
 from expected group by id,ns,name
), counts as (
 select r.*,(select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
 where n.nspname=r.ns and p.proname=r.name and p.prokind='f') actual
 from resolved r
)
select id||'|'||case when actual=0 then 'ABSENT' when found<>expected then 'SIGNATURE'
 when actual<>expected then 'OVERLOAD' else 'OK' end
 from counts where pg_catalog.current_setting('transaction_read_only')='on' order by id;