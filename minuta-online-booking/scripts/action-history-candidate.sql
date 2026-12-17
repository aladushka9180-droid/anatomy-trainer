-- Candidate only. Preserve v93 trigger identities, owner, grants and existing event rows.
begin;
set local lock_timeout='3s';
do $patch$
declare f regprocedure; body text; ddl text;
begin
  f:='public.capture_minuta_booking_event_v93()'::regprocedure;
  select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into strict body,ddl from pg_proc where oid=f;
  if md5(body) <> '70c5d60f8c7372ed557c10578226ce41' and md5(body)<>'bd12cd7f9b824336c5800774e946abbf' then raise exception 'Unexpected % definition', f; end if;
  ddl:=replace(ddl,$a$'source',new.booking_source$a$,$b$'source',new.booking_source,
    'old_performer_id',case when tg_op='UPDATE' then old.performer_id end,'new_performer_id',new.performer_id,
    'old_performer_name',case when tg_op='UPDATE' then (select display_name from public.performer_profiles where id=old.performer_id) end,
    'old_duration_minutes',case when tg_op='UPDATE' then old.duration_minutes end,'new_duration_minutes',new.duration_minutes,
    'old_planned_rub',case when tg_op='UPDATE' then v_old_value end,'new_planned_rub',v_new_value$b$);
  ddl:=replace(ddl,$a$if v_event='booking_updated' and v_old_value=v_new_value then$a$,$b$if v_event='booking_updated' and v_old_value=v_new_value and old.status is not distinct from new.status then$b$);
  if position($a$'source',new.booking_source$a$ in body)=0 or position($a$if v_event='booking_updated' and v_old_value=v_new_value then$a$ in body)=0 then raise exception 'Unknown anchors'; end if;
  if strpos(ddl,$a$'old_duration_minutes'$a$)=0 or strpos(ddl,$a$old.status is not distinct from new.status$a$)=0 then raise exception 'Missing booking details'; end if;
  execute ddl;
  if (select md5(prosrc) from pg_proc where oid=f) <> '85f22f83e1aaa85b7f84f8030bdc3e1c' and (select md5(prosrc) from pg_proc where oid=f) <> 'd2638fcadd6abdeb7f561238b3e268d5' then raise exception 'Unexpected % result', f; end if;
  f:='public.capture_minuta_outcome_event_v93()'::regprocedure;
  select replace(prosrc,chr(13),''),replace(pg_get_functiondef(oid),chr(13),'') into strict body,ddl from pg_proc where oid=f;
  if md5(body) <> 'd0552ab402572ff75a06e865d19487b9' and md5(body)<>'a47cb0d44c316e789082da119f2d679d' then raise exception 'Unexpected % definition', f; end if;
  ddl:=replace(ddl,$a$'new_amount_rub',new.amount_rub$a$,$b$'new_amount_rub',new.amount_rub,
    'old_actual_minutes',case when tg_op='UPDATE' then old.actual_duration_minutes end,'new_actual_minutes',new.actual_duration_minutes,
    'old_calculated_rub',case when tg_op='UPDATE' then old.calculated_amount_rub end,'new_calculated_rub',new.calculated_amount_rub$b$);
  ddl:=replace(ddl,$a$if v_event is null then return new; end if;$a$,$b$if v_event is null and tg_op='UPDATE' and (old.visit_status is distinct from new.visit_status or old.calculated_amount_rub is distinct from new.calculated_amount_rub or old.amount_rub is distinct from new.amount_rub) then v_event:='booking_updated'; end if;
  if v_event is null then return new; end if;$b$);
  if position($a$'new_amount_rub',new.amount_rub$a$ in body)=0 or position($a$if v_event is null then return new; end if;$a$ in body)=0 then raise exception 'Unknown anchors'; end if;
  execute ddl;
  if (select md5(prosrc) from pg_proc where oid=f) <> 'f2783d8a8de3b4fb3b5ad7202f8d37cf' and (select md5(prosrc) from pg_proc where oid=f) <> 'c57a2efb5c7f5a483f517db20ddfd1d2' then raise exception 'Unexpected % result', f; end if;
end $patch$;
commit;
