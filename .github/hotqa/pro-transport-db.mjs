import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
export async function makeTestWorkspace(repo,{org,locationId,serviceId,performerId,date}){
 const {PGlite}=await import(pathToFileURL(process.env.MINUTA_PGLITE_MODULE).href);
 const src=await import(pathToFileURL(repo+'/minuta-online-booking/tests/hot-windows-fixture.mjs').href);
 const db=new PGlite();
 const seed=src.fixture.replaceAll(src.org,org).replaceAll(src.loc,locationId).replaceAll(src.svc,serviceId)
   .replaceAll(src.staff,performerId).replaceAll("'demo'","'minuta-hot-abcdefghijklmno'")
   .replace('generate_series(8,20)','generate_series(11,20)');
 const scalar=async(q,...a)=>Object.values((await db.query(q,a)).rows[0])[0];
 const role=()=>db.exec("reset role;set request.jwt.claim.sub='"+performerId+"';set role authenticated");
 const read=({p_organization,p_location,p_date,p_service})=>scalar('select public.get_minuta_hot_workspace_v1($1,$2,$3,$4)',p_organization,p_location,p_date,p_service);
 const write=cmd=>scalar('select public.write_minuta_hot_window_v1($1,$2,$3)',org,locationId,JSON.stringify(cmd));
 try{
  await db.exec(seed);await db.exec(src.migration);
  await db.query("update organization_memberships set role='owner' where user_id=$1",[performerId]);
  await db.query("update services set active=false where performer_id<>$1",[performerId]);
  for(const time of ['12:00','15:00'])await db.query("insert into bookings(organization_id,location_id,performer_id,service_id,booking_date,booking_time,duration_minutes,status,original_price_rub,total_price_rub) values($1,$2,$3,$4,$5,$6,60,'confirmed',2500,2500)",[org,locationId,performerId,serviceId,date,time]);
  await role();
  const snapshot=()=>read({p_organization:org,p_location:locationId,p_date:date,p_service:null});
  const first=await snapshot();
  assert(first.slots.some(s=>s.time==='13:00')&&!first.slots.some(s=>s.time==='12:00'||s.time==='15:00'));
  const {revision}=await write({action:'settings',requestId:crypto.randomUUID(),settings:{...first.settings,minPrice:150000,afterCancel:true}});
  await db.exec("reset role;update services set name='Стрижка с уходом, консультацией и профессиональной укладкой длинных волос с подбором формы'");await role();
  const offer=async h=>write({action:'publish',requestId:crypto.randomUUID(),date,time:h+':00',locationId,serviceId,
    settingsRevision:revision,base:250000,price:190000,lead:30,startsAt:date+'T'+h+':00:00+04:00',
    endsAt:date+'T'+(h+1)+':00:00+04:00',expiresAt:date+'T'+(h-1)+':30:00+04:00'});
  const old=await offer(14);
  await write({action:'remove',offerId:old.savedId,revision:old.revision,requestId:crypto.randomUUID()});
  const now=await offer(13);
  const x=await snapshot();
  assert.deepEqual(x.offers.map(o=>o.state),['active','removed']);
  return {read,revision,now,close:()=>db.close()};
 }catch(error){await db.close();throw error}
}