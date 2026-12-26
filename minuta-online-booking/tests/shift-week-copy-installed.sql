-- Run after each installation, as the installing role on the isolated clone.
do $check$
declare
  helper oid := 'public.minuta_shift_week_copy_plan_v195(uuid,date,date,uuid,uuid)'::regprocedure;
  preview oid := 'public.preview_minuta_staff_shift_week_copy(uuid,date,date,uuid,uuid)'::regprocedure;
  writer oid := 'public.copy_minuta_staff_shift_week(uuid,date,date,uuid,uuid,text,uuid)'::regprocedure;
  receipts oid := 'public.staff_shift_week_copy_receipts'::regclass;
begin
  if not exists (select from pg_class where oid=receipts and relrowsecurity and relowner=current_user::regrole)
    or exists (select from pg_policy where polrelid=receipts)
    or has_table_privilege('authenticated', receipts, 'select,insert,update,delete,truncate,references,trigger')
    or has_table_privilege('anon', receipts, 'select,insert,update,delete,truncate,references,trigger')
    or not has_table_privilege('service_role', receipts, 'select')
    or exists (select from pg_proc where oid in (helper,preview,writer)
      and (not prosecdef or proowner<>current_user::regrole
        or not coalesce('search_path=""'=any(proconfig),false)
        or has_function_privilege('anon',oid,'execute')
        or has_function_privilege('authenticated',oid,'execute')<>(oid<>helper)))
  then raise exception 'copy_week_acl_mismatch'; end if;
end $check$;
