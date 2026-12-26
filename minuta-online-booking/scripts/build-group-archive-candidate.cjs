const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const dir=path.resolve(__dirname,'../recovery/candidates/group-participant'),base='242ffc8d9bf87582a8e3d7bd85de4357a8646695';
const files=[['supabase-migration-v100.sql','get_minuta_group_booking_role','uuid'],['supabase-migration-v80.sql','get_minuta_group_booking_admin','uuid,date,date'],['supabase-migration-v80.sql','write_minuta_group_booking_audit','uuid,text,uuid,uuid,jsonb']];
const guards=files.map(([file,name,args])=>{const s=execFileSync('git',['cat-file','blob',base+':minuta-online-booking/'+file]).toString().replaceAll('\r',''),a=s.indexOf('create or replace function public.'+name+'('),m=s.slice(a).match(/\bas\s+\$([a-z0-9_]*)\$([\s\S]*?)\$\1\$/i);if(a<0||!m)throw Error('Missing '+name);const hash=crypto.createHash('md5').update(m[2]).digest('hex');return `if not exists(select 1 from pg_proc where oid=to_regprocedure('public.${name}(${args})') and pg_get_userbyid(proowner)='postgres' and prosecdef and proconfig=array['search_path=""']::text[] and md5(replace(prosrc,chr(13),''))='${hash}') then raise exception 'group_archive_unknown_${name}';end if;`;}).join('\n');
fs.writeFileSync(path.join(dir,'archive-candidate.sql'),`begin;
set local lock_timeout='10s';set local statement_timeout='2min';
do $$ begin ${guards}
 if to_regclass('public.group_participant_terms_candidate') is null or to_regclass('public.group_finance_sources_candidate') is null
  or not exists(select 1 from pg_attribute where attrelid='public.notification_outbox'::regclass and attname='group_participant_id' and not attisdropped) then raise exception 'group_archive_requires_group_finance_reminder_candidate';end if;
end $$;
`+fs.readFileSync(path.join(dir,'archive-body.sql'),'utf8')+'\ncommit;\n');
console.log('Generated unnumbered archive candidate, no database access.');
