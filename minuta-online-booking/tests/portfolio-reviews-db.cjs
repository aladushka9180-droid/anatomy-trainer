// Default: PGlite in memory. Native adapter verifies its disposable cluster before fixture creation.
const assert=require('node:assert/strict');
const path=require('node:path');
const read=file=>require('node:fs').readFileSync(path.join(__dirname,'..',file),'utf8').replaceAll('\r\n','\n');
const fragment=(s,from,to)=>{const a=s.indexOf(from),b=s.indexOf(to,a);assert.ok(a>=0&&b>a);return s.slice(a,b)};
const id=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const key=(slug,organization=org)=>require('node:crypto').createHash('sha256').update(organization+slug).digest('hex');
const org='33333333-3333-4333-8333-333333333333',user='11111111-1111-4111-8111-111111111111';
const candidate=read('recovery/candidates/portfolio-reviews/candidate.sql');
const rollback=read('recovery/candidates/portfolio-reviews/rollback.sql');
async function fixture(db=new (require('@electric-sql/pglite').PGlite)()){
  const v61=read('supabase-migration-v61.sql'), v159=read('supabase-migration-v159.sql');
  const sql=s=>db.exec(s);
  const rows=async(s,args=[])=>(await db.query(s,args)).rows;
  await sql(`
    create role anon;create role authenticated;create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.organizations(id uuid primary key,public_slug text,status text,public_booking_enabled boolean);
    create table public.organization_memberships(organization_id uuid,user_id uuid,role text,active boolean,is_bookable boolean,primary key(organization_id,user_id));
    create table public.performer_profiles(id uuid primary key,display_name text);
    create table public.client_accounts(id uuid primary key);
    create table public.services(id uuid primary key,name text,performer_id uuid,active boolean,price_rub int default 100);
    create table public.bookings(id uuid primary key,client_name text,service_id uuid,performer_id uuid,organization_id uuid,status text,client_account_id uuid,manage_token uuid);
    create table public.booking_policies(performer_id uuid,cancel_cutoff_hours int,reschedule_cutoff_hours int,max_reschedules int);
    create table public.service_public_details_v159(service_id uuid,short_description text,highlights text[],important_note text,photo_storage_path text,photo_alt text,photo_width integer,photo_height integer);
    create table public.booking_outcomes(booking_id uuid primary key,visit_status text);
    ${fragment(read('supabase-migration-v41.sql'),'create or replace function public.touch_minuta_updated_at()', 'drop trigger if exists booking_policies_touch_updated_at')}
    ${fragment(v61,'create table if not exists public.booking_reviews','create or replace function public.provider_delete_booking')}
    ${fragment(v61,'create or replace function public.get_provider_booking_reviews()', 'create or replace function public.get_client_bookings_v2')}
    ${fragment(v61,'create or replace function public.get_client_bookings_v2', 'revoke all on function public.submit_booking_review')}
    ${fragment(v61,'revoke all on function public.get_client_bookings_v2(text)', 'commit;')}
    ${fragment(v159,'create function public.get_public_service_cards_v159','commit;')}
    insert into organizations values ('${org}','local-native-fixture','active',true),('${id(50)}','other-org','active',true);
    insert into organization_memberships values ('${org}','${user}','owner',true,true),('${org}','${id(30)}','specialist',true,true),
      ('${id(50)}','${user}','owner',true,true);
    insert into performer_profiles values ('${user}','Мастер'),('${id(30)}','Другой мастер');
    insert into client_accounts values ('${id(40)}');
    insert into services values ('${id(90)}','Массаж спины','${user}',true),('${id(91)}','Консультация','${user}',true);
  `);
  for(let i=0;i<3;i++){
    const rid=id(i+1),visit=id(i+10),service=id(90+i%2);
    await rows("insert into bookings values ($1,$2,$3,$4,$5,'confirmed',$6,$7)",[visit,'Учебный клиент '+(i+1),service,user,org,id(40),id(i+70)]);
    await rows("insert into booking_outcomes values ($1,'completed')",[visit]);
    await rows('insert into booking_reviews(id,booking_id,performer_id,service_id,client_account_id,rating,review_text,published,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [rid,visit,user,service,id(40),[5,3,4][i],['Очень бережно, спасибо!','Удобная запись, пришлось немного подождать.',''][i],i!==1,'2026-12-'+(16-i)+'T11:00:00Z']);
  }
  // Only session resolution is stubbed. Run the actual v155 writer against a synthetic booking.
  await sql(`
    alter table bookings add column booking_code text,add column duration_minutes integer,add column total_price_rub integer,
      add column booking_date date,add column booking_time time,add column booking_policy_snapshot jsonb,add column reschedule_count int,
      add column deposit_amount_rub int,add column payment_status text,add column payment_url text,add column payment_due_at timestamptz,add column refund_status text;
    create function public.resolve_client_session(text) returns table(client_account_id uuid)
      language sql as $$select coalesce(nullif(current_setting('fixture.client',true),''),'${id(40)}')::uuid$$;
    create function public.resolve_client_identity_session_v155(text)
    returns table(session_id uuid,session_scope text,client_account_id uuid,claimed_booking_id uuid,organization_id uuid)
    language sql as $$select '${id(60)}'::uuid,'booking'::text,null::uuid,'${id(10)}'::uuid,null::uuid$$;
    ${fragment(read('supabase-migration-v155.sql'),'create or replace function public.get_client_bookings_v3(', 'create or replace function public.revoke_client_session(')}
    revoke all on function public.get_client_bookings_v3(text) from public;
    grant execute on function public.get_client_bookings_v3(text) to anon,authenticated;
    comment on function public.get_client_bookings_v3(text) is 'minuta_client_identity_v155';
  `);
  async function as(actor,s,args=[]){
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor||'']);
    await sql(actor?'set role authenticated':'set role anon');
    let result;
    try{result=await rows(s,args)}
    catch(e){await sql('reset role').catch(()=>{});throw e}
    await sql('reset role');return result;
  }
  async function rpc(actor,name,p={}){
    switch(name){
      case 'get_minuta_portfolio_reviews':return (await as(actor,'select public.get_minuta_portfolio_reviews($1) data',[p.p_organization]))[0].data;
      case 'moderate_minuta_portfolio_review':return (await as(actor,'select public.moderate_minuta_portfolio_review($1,$2,$3,$4,$5,$6) data',[p.p_organization,p.p_review,p.p_revision,p.p_action,p.p_edition??null,p.p_permission_confirmed??false]))[0].data;
      case 'get_minuta_review_widget':return as(null,'select * from public.get_minuta_review_widget($1,$2)',[p.p_slug,p.p_key]);
      default:throw Error('unknown fixture operation');
    }
  }
  return {db,sql,as,rows,rpc};
}
module.exports={fixture,id,org,user,candidate,rollback};

if(require.main===module)(async()=>{
  const {db,sql,as,rows,rpc}=await fixture();
  let checks=0;
  function eq(a,b){assert.deepEqual(a,b);checks++}
  async function deny(p,code='42501'){await assert.rejects(p,e=>e.code===code);checks++}
  const feed=(actor=user,scope=org)=>rpc(actor,'get_minuta_portfolio_reviews',{p_organization:scope});
  const change=async(action,rev,actor=user,scope=org,review=id(1))=>rpc(actor,'moderate_minuta_portfolio_review',{p_organization:scope,p_review:review,p_revision:rev,p_action:action,p_edition:action==='approve'?(await feed()).items.find(r=>r.review_id===review)?.edition:null,p_permission_confirmed:action==='approve'});
  const widget=(slug='local-native-fixture')=>rpc(null,'get_minuta_review_widget',{p_slug:slug,p_key:key(slug)});
  const old=()=>as(user,'select * from get_provider_booking_reviews()');
  const service=()=>as(null,'select * from get_public_service_reviews_v159($1)',[id(90)]);
  const legacy=()=>rows("select pg_get_functiondef(oid) body,proacl,proowner from pg_proc where pronamespace='public'::regnamespace and proname in ('get_client_bookings_v2','get_client_bookings_v3','get_public_booking_reviews','get_provider_booking_reviews','get_public_service_cards_v159','get_public_service_reviews_v159') order by oid");
  try{
    const original=await legacy(),originalRows=await old();
    const permissions=()=>rows("select oid,proacl,proowner,prosecdef from pg_proc where pronamespace='public'::regnamespace and proname in ('get_client_bookings_v2','get_client_bookings_v3','get_public_booking_reviews','get_provider_booking_reviews','get_public_service_cards_v159','get_public_service_reviews_v159','submit_booking_review','set_booking_review_published') order by oid");
    const acl=await permissions();
    eq(original.length,6);
    await sql("begin;grant execute on function public.get_provider_booking_reviews() to anon");
    await deny(sql(candidate),'P0001');await sql('rollback');
    await sql("begin;alter function public.get_client_bookings_v3(text) security invoker");
    await deny(sql(candidate),'P0002');await sql('rollback');
    eq(await legacy(),original);
    for(const [field,next] of [['client_account_id',id(41)],['service_id',id(91)],['performer_id',id(30)],['organization_id',null]]){
      await sql('begin');
      await rows('update bookings set '+field+'=$1 where id=$2',[next,id(10)]);
      await assert.rejects(sql(candidate),/review_binding_preflight_failed/);checks++;
      await sql('rollback');eq(await legacy(),original);
    }
    await sql(candidate);eq((await feed()).items.length,3);eq(await widget(),[]);
    eq(await permissions(),acl);
    for(const [field,next] of [['client_account_id',id(41)],['service_id',id(90)],['performer_id',id(30)],['organization_id',id(50)]]){
      await sql('begin');
      await rows('update bookings set '+field+'=$1 where id=$2',[next,id(11)]);
      await assert.rejects(sql(rollback),/review_binding_rollback_failed/);checks++;
      await sql('rollback');eq(await permissions(),acl);
    }
    await deny(as(user,'select * from minuta_review_bindings'));
    await deny(as(null,"select * from get_minuta_portfolio_reviews($1)",[org]));
    await deny(as(null,"select * from get_provider_booking_reviews()"));
    await deny(as(user,'select * from minuta_review_sources'));
    await deny(as(null,'select * from minuta_review_bindings'));
    await sql("begin;grant execute on function public.get_client_bookings_v3(text) to public");
    await deny(sql(rollback),'P0001');await sql('rollback');
    await sql("begin;alter function public.get_client_bookings_v3(text) security invoker");
    await deny(sql(rollback),'P0001');await sql('rollback');
    await sql(rollback);eq(await legacy(),original);eq(await old(),originalRows);
    await sql(candidate);
    await deny(feed(null));await deny(feed(id(49)));await deny(change('remove',0,null));
    await deny(change('remove',0,id(30)));await deny(change('remove',0,user,id(50)));
    await deny(as(user,'select * from minuta_review_actions'));await deny(as(null,'select * from booking_reviews'));
    eq((await feed(user,id(50))).items,[]);eq((await feed(id(30))).items,[]);
    const current=async()=> (await feed()).items.find(r=>r.review_id===id(1));
    const approve=(row,permission=true)=>rpc(user,'moderate_minuta_portfolio_review',{
      p_organization:org,p_review:id(1),p_revision:row.revision,p_action:'approve',p_edition:row.edition,p_permission_confirmed:permission});
    const customer=v=>as(null,"select review_text,manage_token from get_client_bookings_v"+v+"('synthetic')");
    const card=()=>as(null,"select latest_review_text,total_reviews from get_public_service_cards_v159(array[$1::uuid])",[id(90)]);
    const text='Очень бережно, спасибо!',sample=await current();
    await sql('begin');
    await rows('insert into bookings(id,client_name,service_id,performer_id,organization_id,status,client_account_id,manage_token) values($1,$2,$3,$4,$5,$6,$7,$8)',[id(99),'Новый',id(90),user,org,'confirmed',id(40),id(80)]);
    await rows("insert into booking_reviews(id,booking_id,performer_id,service_id,client_account_id,rating,review_text) values($1,$2,$3,$4,$5,5,'Новый')",[id(98),id(99),user,id(90),id(40)]);
    eq((await feed()).items.some(r=>r.review_id===id(98)),true);
    eq(await widget(),[]);
    await sql('rollback');
    await sql('begin');
    await approve(sample);
    await rows('update services set performer_id=$1 where id=$2',[id(30),id(90)]);
    eq(await widget(),[]);eq(await current(),undefined);
    await rows('update services set performer_id=$1 where id=$2',[user,id(90)]);
    eq(await widget(),[]);eq((await current()).published,false);
    await sql('rollback');
    eq((await customer(3))[0],{review_text:text,manage_token:null});
    eq((await customer(2)).some(r=>r.review_text===text),true);
    eq((await card())[0].latest_review_text,text);
    await deny(approve(sample,false),'22023');
    await deny(approve(sample,null),'22023');
    await deny(approve({...sample,edition:'f'.repeat(64)}),'22023');
    eq(await widget(),[]);
    for(const [field,next,prior] of [['client_account_id',id(41),id(40)],['client_account_id',null,id(40)],
      ['service_id',id(91),id(90)],['performer_id',id(30),user],['organization_id',id(50),org]]){
      await sql('begin');
      await approve(sample);eq((await widget()).length,1);
      await rows('update bookings set '+field+'=$1 where id=$2',[next,id(10)]);
      eq(await widget(),[]);eq(await current(),undefined);
      eq((await old()).length,2);
      eq((await service()).length,1);
      eq((await card())[0].total_reviews,1);
      eq((await as(null,'select * from get_public_booking_reviews()')).some(r=>r.review_text===text),false);
      if(field==='client_account_id'&&next)await rows("select set_config('fixture.client',$1,true)",[next]);
      eq((await customer(2)).some(r=>r.review_text===text),false);
      eq((await customer(3))[0],{review_text:null,manage_token:null});
      await sql('savepoint denied');
      if(field==='client_account_id'){
        await deny(as(null,"select submit_booking_review('synthetic',$1,5,'Изменить')",[id(70)]),'P0001');
        await sql('rollback to denied');
      }
      await deny(as(user,'select set_booking_review_published($1,true)',[id(1)]));
      await sql('rollback to denied');
      await deny(change('show',2));await sql('rollback to denied');
      await rows('update bookings set '+field+'=$1 where id=$2',[prior,id(10)]);
      eq(await widget(),[]);eq((await current()).published,false);
      eq((await current()).history[0].reason,'binding_changed');
      await change('show',(await current()).revision);eq(await widget(),[]);
      await deny(approve(sample),'22023');await sql('rollback to denied');
      await rows('update bookings set '+field+'=$1 where id=$2',[prior,id(10)]);
      await change('show',(await current()).revision);await approve(await current());eq((await widget()).length,1);
      await sql('rollback');
    }
    await sql('begin');
    await approve(sample);
    await rows("update services set name='Изменено' where id=$1",[id(90)]);
    eq(await widget(),[]);eq((await current()).history[0].reason,'service_changed');
    await rows("update services set name='Массаж спины' where id=$1",[id(90)]);
    eq(await widget(),[]);await approve(await current());
    eq(await rpc(null,'get_minuta_review_widget',{p_slug:'local-native-fixture',p_key:key('local-native-fixture',id(50))}),[]);
    await sql("update organizations set public_slug='changed' where public_slug='local-native-fixture'");
    await sql("update organizations set public_slug='local-native-fixture' where public_slug='other-org'");
    eq(await widget(),[]);eq((await widget('changed')).length,1);
    await sql('rollback');
    await sql('begin');
    await approve(sample);
    await as(null,"select submit_booking_review('synthetic',$1,3,'Текст обновлён')",[id(70)]);
    eq(await widget(),[]);eq((await current()).edition===sample.edition,false);
    const log=await rows("select operation,actor_id,reason,encode(edition,'hex') as edition from minuta_review_actions order by id");
    eq(log,[{operation:'approve',actor_id:user,reason:'performer_confirmed_permission',edition:sample.edition},
      {operation:'revoke',actor_id:null,reason:'content_changed',edition:sample.edition}]);
    await approve(await current());eq((await widget())[0].review_text,'Текст обновлён');
    await sql('rollback');
    eq((await change('approve',0)).revision,'1');eq((await widget()).length,1);eq(await widget('other-org'),[]);
    eq(Object.keys((await widget())[0]).sort(),['created_at','rating','review_text','service_name']);
    await deny(change('approve',0),'22023');
    await change('withdraw',1);eq(await widget(),[]);eq((await service()).length,2);
    await change('approve',2);
    for(const [table,set,where,undo] of [
      ['services','active=false',"id='"+id(90)+"'",'active=true'],
      ['organization_memberships','is_bookable=false',"user_id='"+user+"'",'is_bookable=true'],
      ['organizations','public_booking_enabled=false',"id='"+org+"'",'public_booking_enabled=true'],
      ['booking_outcomes',"visit_status='no_show'","booking_id='"+id(10)+"'","visit_status='completed'"],
      ['bookings',"status='cancelled'","id='"+id(10)+"'","status='confirmed'"]]){
      await sql('update '+table+' set '+set+' where '+where);eq(await widget(),[]);
      await sql('update '+table+' set '+undo+' where '+where);eq((await widget()).length,1);
    }
    await as(user,'select set_booking_review_published($1,false)',[id(1)]);
    eq(await widget(),[]);eq((await old()).length,3);eq((await service()).length,1);
    await as(user,'select set_booking_review_published($1,true)',[id(1)]);eq(await widget(),[]);
    await change('approve',5);
    const edit=(text,token=id(70))=>as(null,"select submit_booking_review('synthetic',$1,5,$2) review",[token,text]);
    await deny(edit('Другой визит',id(71)),'P0001');
    eq((await edit('Обновлено'))[0].review,id(1));
    eq(await widget(),[]);await change('approve',7);
    await sql("update organization_memberships set role='admin' where user_id='"+user+"'");
    await deny(change('remove',8));
    await sql("update organization_memberships set role='owner' where user_id='"+user+"'");
    await change('remove',8);eq(await widget(),[]);eq((await old()).length,2);eq((await service()).length,1);
    eq((await as(null,'select * from get_public_booking_reviews()')).length,1);
    await deny(as(user,'select set_booking_review_published($1,true)',[id(1)]));
    await deny(edit('Изменение после удаления'));
    await deny(change('restore',8),'22023');
    eq((await feed()).items[0].removed,true);
    await sql("update organization_memberships set role='specialist' where user_id='"+user+"'");
    await deny(change('restore',9));eq((await feed()).items.length,2);
    await sql("update organization_memberships set role='owner' where user_id='"+user+"'");
    await change('restore',9);const item=(await feed()).items[0];
    eq([item.review_text,item.published,item.approved,item.removed],['Обновлено',false,false,false]);
    eq(item.history.slice(0,2).map(h=>h.action),['restore','remove']);
    await change('show',10);await change('hide',11);
    eq((await feed()).items.length,3);eq((await old()).length,3);
    await change('show',12);
    await rows("update booking_reviews set review_text='abc@example.invalid' where id=$1",[id(1)]);
    await deny(change('approve',14),'22023');
    await sql("update organization_memberships set active=false where user_id='"+user+"'");
    await deny(feed());await deny(change('remove',14));
    await deny(sql(rollback),'P0001');await sql('rollback');
    eq((await rows('select count(*)::int n from booking_reviews'))[0].n,3);
    {const detached=await fixture();
     try{
       await detached.rows('update bookings set client_account_id=null where id=$1',[id(10)]);
       await detached.sql(candidate);
       const visible=(await detached.rpc(user,'get_minuta_portfolio_reviews',{p_organization:org})).items;
       eq(visible.length,2);eq(visible.some(r=>r.review_id===id(1)),false);
       eq((await detached.as(user,'select * from get_provider_booking_reviews()')).length,2);
       await detached.sql(rollback);
       eq((await detached.rows("select count(*)::int n from pg_proc where pronamespace='public'::regnamespace and proname='get_minuta_portfolio_reviews'"))[0].n,0);
       checks++;
       console.log('PASS detached legacy review is hidden by every reading and tolerated by install and rollback preflight');
     } finally {await detached.db.close()}
    }
    console.log('PASS '+checks+' assertions, offline PGlite, real v61/v155 writer/v159, rollback + reapply and history guard');
  } finally {await db.close()}
})().catch(e=>{console.error(e.message,e.code,e.where?.slice(0,240),e.stack.split('\n').filter(l=>l.includes(__filename)).slice(0,2));process.exitCode=1});
