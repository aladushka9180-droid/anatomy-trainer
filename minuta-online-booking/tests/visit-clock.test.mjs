import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
function part(s,start,end){
  const a=s.indexOf(start),b=s.indexOf(end,a+start.length);
  assert.ok(a>=0 && b>a);return s.slice(a,b);
}
const provider=read('provider.js'),profile=read('client-profile-card.js');
const org={id:'org',locations:[{id:'east',timezone:'Asia/Yekaterinburg',is_primary:true},{id:'west',timezone:'Europe/Moscow'}]};
const clock=runInNewContext(part(provider,'var visitOrganization;','function scheduleNowMarkerMarkup')+
  part(provider,'function bookingStart(item)','function buildNotificationTasks')+
  part(profile,'  const civil=item','  function historyItem')+
  'visitOrganization=()=>org;const current={bookingStart};({businessTodayIso,businessClock,bookingStart,historyGroups,visitZone})',{org});
const now=new Date('2026-12-31T19:30:00Z');
assert.equal(clock.businessTodayIso(now),'2027-01-01');
assert.equal(clock.businessClock(now).label,'00:30');
org.locations.reverse();org.locations[0].is_primary=true;org.locations[1].is_primary=false;
assert.equal(clock.businessTodayIso(now),'2026-12-31');
assert.equal(clock.businessClock(now).label,'22:30');
const row=(id,location_id,booking_time)=>({id,location_id,booking_time,booking_date:'2027-01-01'});
const rows=[row('past','east','00:15'),row('second','west','00:15'),row('first','east','00:45')];
const groups=clock.historyGroups(rows,()=>({visit_status:'scheduled'}),now);
assert.equal(groups.past.map(x=>x.id).join(','),'past');
assert.equal(groups.upcoming.map(x=>x.id).join(','),'first,second');
assert.equal(clock.bookingStart(rows[0]).toISOString(),'2026-12-31T19:15:00.000Z');
assert.equal(clock.visitZone({location_timezone:'bad/zone'}),'Europe/Samara');
const dst=booking_date=>clock.bookingStart({booking_date,booking_time:'02:30',location_timezone:'Europe/Berlin'});
assert.ok(Number.isNaN(+dst('2026-03-29')));
assert.equal(dst('2026-10-25').toISOString(),'2026-10-25T01:30:00.000Z');
console.log('Branch switching, mixed history order, midnight, missing and repeated hours PASS');
const window={bookingStart:clock.bookingStart};
runInNewContext(read('client-directory.js'),{window});
const facts=window.MinutaClientDirectory.facts({bookings:rows},()=>({visit_status:'scheduled'}),[],String,now);
assert.equal(facts.next,clock.bookingStart(rows[2]).toISOString());
let attempts=0;
const failed={id:'demo',status:'failed',last_error_code:'telegram_delivery_unknown'};
const retry=runInNewContext(part(provider,'async function retryAutomaticNotification(', 'function bookingStart(')+'retryAutomaticNotification',{
  currentUser:{id:"demo"},sessionGeneration:1,organizationController:{getActiveOrganization:()=>org},sessionIsCurrent:()=>true,notificationOutboxRemoteAvailable:true,notificationOutbox:[failed],requireWrites:()=>true,
  db:{rpc:async()=>{attempts++;return {data:'pending'}}},renderAutomaticNotifications(){},renderNotifications(){},notify(){},loadBookingSettings(){}
});
await retry(failed.id,{});
assert.equal(attempts,0);
failed.last_error_code='temporary_failure';
const button={};
await Promise.all([retry(failed.id,button),retry(failed.id,button)]);
assert.equal(attempts,1);
assert.equal(failed.status,'pending');
