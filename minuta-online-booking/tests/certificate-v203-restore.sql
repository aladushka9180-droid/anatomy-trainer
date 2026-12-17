begin;
do $$begin if current_database()<>'eldion_rehearsal' then raise exception 'isolated_database_required';end if;end $$;
select gen_random_uuid() as org, gen_random_uuid() as uid \gset
set local session_replication_role=replica;
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data)
values(:'uid','authenticated','authenticated','cert-'||:'uid'||'@example.invalid','{}','{}');
insert into public.organizations(id,name) values(:'org','Test certificate v203');
insert into public.locations(organization_id,name,is_primary) values(:'org','Test office',true);
insert into public.organization_memberships(organization_id,user_id,role,active,is_bookable) values(:'org',:'uid','owner',true,true);
set local session_replication_role=origin;
select set_config('request.jwt.claim.sub', :'uid',true),set_config('cert.org',:'org',true);
set local role authenticated;
do $$
declare
 org uuid:=current_setting('cert.org')::uuid;
 ws jsonb; tid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); draft uuid:=gen_random_uuid(); rev uuid:=gen_random_uuid();
 layout jsonb:='{"procedure":{"x":0.5,"y":0.674,"width":0.8,"size":0.031,"italic":true},"date":{"x":0.213,"y":0.755,"width":0.265,"size":0.023,"italic":false},"number":{"x":0.783,"y":0.755,"width":0.265,"size":0.023,"italic":false}}';
 tpl jsonb; item jsonb; receipt jsonb;
begin
 ws:=public.get_minuta_certificate_design_workspace(org);
 if ws->>'current_role' is distinct from 'owner' then raise exception 'wrong_role';end if;
 tpl:=jsonb_build_object('id',tid,'name','QA Cert 203','layout',layout,'image_data','data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','font_files','{}'::jsonb);
 perform public.save_minuta_certificate_design(org,tpl);
 perform public.save_minuta_certificate_draft(org,draft,jsonb_build_object('form','{"content-mode":"custom","custom-text":"QA Test","number-mode":"auto","number":"","date":"","expiry":"","font":"Times New Roman"}'::jsonb,'template',tpl,'client',null),null,rev);
 item:=jsonb_build_object('template_id',tid,'content_mode','custom','service_id',null,'service_name',null,'duration_minutes',null,'sessions',null,'procedure','QA Cert 203','issued_on',ws->>'today','expires_on',ws->>'today','number','1','number_mode','auto','remind_days',7,'font_family','Times New Roman','layout',layout);
 receipt:=public.record_minuta_certificate_issue(org,item,rid);
 if receipt#>>'{record,id}' is null or receipt#>>'{record,id}' is distinct from public.record_minuta_certificate_issue(org,item,rid)#>>'{record,id}' then raise exception 'replay_failed';end if;
 perform public.get_minuta_certificate_issue_history(org,'','all',null);
end $$;
commit;
