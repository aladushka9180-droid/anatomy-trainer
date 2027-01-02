// Emit only synthetic inputs. The shell harness starts its own, socket-only cluster.
import {mkdirSync,writeFileSync} from 'node:fs';
import {fixture,migration,org,loc,svc,owner,id} from './hot-windows-fixture.mjs';
import {resolve} from 'node:path';
const target=resolve(process.argv[2]);
mkdirSync(target);
const emit=(name,src)=>writeFileSync(target+'/'+name,src,{flag:'wx'});
emit('setup.sql',fixture+'\n'+migration+`
set role authenticated;
select set_config('request.jwt.claim.sub','${owner}',false);
select public.write_minuta_hot_window_v1('${org}','${loc}',jsonb_build_object(
 'action','publish','requestId','${id(17)}','date',current_date+5,'time','10:00','serviceId','${svc}','locationId','${loc}',
 'lead',60,'settingsRevision','00000000-0000-0000-0000-000000000000','base',250000,'price',200000,
 'startsAt',(current_date+5+time '10:00') at time zone 'Europe/Samara',
 'endsAt',(current_date+5+time '11:00') at time zone 'Europe/Samara',
 'expiresAt',(current_date+5+time '09:00') at time zone 'Europe/Samara'));
reset role;
create function public.contend(req uuid,offer uuid,revision uuid) returns text language plpgsql as $$
begin
 return public.book_minuta_hot_window_v1(req,'demo','${loc}','${svc}',current_date+5,'10:00',
  'Тест','70000000001','',offer,revision,2000,60)->>'result_code';
exception when sqlstate 'P0001' then
 if sqlerrm='slot_unavailable' then return sqlerrm;end if;
 raise;
end $$;
`);
for(const [name,rid] of [['winner',18],['other',19],['same',18]]){
 emit(name+'.sql',`set role anon;
 select public.contend('${id(rid)}',:'offer',:'revision');
`);
}
emit('assert.sql',`do $$
begin
 if (select count(*) from bookings)<>1 or (select count(*) from minuta_hot.terms)<>1
 or (select count(*) from minuta_hot.offers where state='taken')<>1
 or (select count(*) from minuta_hot.receipts)<>2
 or (select count(*) from booking_session_items where price_rub=2000)<>1
 or (select count(*) from bookings where request_id='${id(18)}' and total_price_rub=2000 and original_price_rub=2500)<>1
 then raise exception 'not_exactly_once';end if;
end $$;`);
