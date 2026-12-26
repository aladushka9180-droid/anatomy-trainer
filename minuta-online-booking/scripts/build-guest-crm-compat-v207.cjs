const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),file=path.join(root,'supabase-migration-v207-client-guests.sql');
const source=fs.readFileSync(path.join(root,'supabase-migration-v134.sql'),'utf8').replace(/\r\n/g,'\n');
const start=source.indexOf('create or replace function public.save_minuta_client_identity_v134(');
const end=source.indexOf('revoke all on function public.save_minuta_client_identity_v134',start);
if(start<0||end<=start)throw Error('Missing original v134 rename');
const body=source.slice(start,end).match(/\$\$([\s\S]*)\$\$/)[1];
const conflict='    or exists(select 1 from public.client_result_series result where result.organization_id=p_organization and result.client_phone=v_new_phone)';
const ret='  return jsonb_build_object(';
for(const token of [conflict,ret])if(body.split(token).length!==2)throw Error('v134 source drift');
const hash=crypto.createHash('sha256').update(body).digest('hex');
const block=`-- CRM_V134_COMPAT_BEGIN
-- Generated from the pinned existing v134 rename; preserve its API and ACL.
create table public.guest_crm_source_v207(id boolean primary key default true check(id),definition text not null);
alter table public.guest_crm_source_v207 enable row level security;
revoke all on public.guest_crm_source_v207 from public,anon,authenticated,service_role;
do $crm$ declare v_oid oid;v_body text;v_definition text;begin
 v_oid:=to_regprocedure('public.save_minuta_client_identity_v134(uuid,text,text,text)');
 select replace(prosrc,chr(13),'') into v_body from pg_proc where oid=v_oid;
 if v_oid is null or encode(pg_catalog.sha256(convert_to(v_body,'UTF8')),'hex') is distinct from '${hash}' then
  raise exception using errcode='55000',message='guest_crm_source_drift';end if;
 v_definition:=pg_get_functiondef(v_oid);
 insert into public.guest_crm_source_v207(definition) values(v_definition);
 v_definition:=replace(v_definition,chr(13),'');
 v_definition:=replace(v_definition,$old$${conflict}$old$,$new$${conflict}
    or exists(select 1 from public.client_guests_v207 guest where guest.organization_id=p_organization and guest.booker_phone=v_new_phone)$new$);
 v_definition:=replace(v_definition,$old$${ret}$old$,$new$  -- Include every profile of this CRM contact, including profiles whose last
  -- future booking was deleted. Never merge with another contact's metadata.
  if v_new_phone<>v_old_phone then
    update public.client_guests_v207 set booker_phone=v_new_phone
    where organization_id=p_organization and booker_phone=v_old_phone;
  end if;
${ret}$new$);
 execute v_definition;
end $crm$;
-- CRM_V134_COMPAT_END`;
let sql=fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n');
const markers=/-- CRM_V134_COMPAT_BEGIN[\s\S]*?-- CRM_V134_COMPAT_END/;
if(markers.test(sql))sql=sql.replace(markers,()=>block);
else{
 const anchor='create function public.book_minuta_guest_v207(';
 if(sql.split(anchor).length!==2)throw Error('Missing v207 insertion point');
 sql=sql.replace(anchor,()=>block+'\n\n'+anchor);
}
if(process.argv.includes('--check')){
 if(sql!==fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n'))throw Error('Generated v207 CRM block drift');
}else fs.writeFileSync(file,sql);
console.log('Pinned v134 CRM compatibility '+hash);
