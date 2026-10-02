// UI -> localhost RPC adapter -> native PostgreSQL. Synthetic identities; no hosted Auth or production writes.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,randomBytes} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
const endpoint=new URL(process.env.MINUTA_TEST_DATABASE_URL);
assert.equal(endpoint.hostname,'127.0.0.1');assert.equal(endpoint.pathname,'/eldion-message-fixture');
assert.equal(process.env.MINUTA_TEST_MIGRATION_CONFIRM,'MIGRATE_ONLY_ISOLATED_TEST_DATABASE');
const {default:pg}=await import(pathToFileURL(process.env.MINUTA_PG_MODULE));
const {chromium}=await import(pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE));
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const output=path.resolve(process.env.MINUTA_MESSAGES_OUTPUT||path.join(root,'../../native-message-proof'));fs.mkdirSync(output,{recursive:true});
const owner=randomUUID(),agent=randomUUID(),org=randomUUID(),account=randomUUID(),booking=randomUUID(),service=randomUUID(),token=randomBytes(32).toString('hex');
const pool=new pg.Pool({connectionString:endpoint.href,max:6});
await pool.query('insert into auth.users(id) values($1),($2)',[owner,agent]);
await pool.query('insert into organizations(id) values($1)',[org]);
await pool.query("insert into organization_memberships values($1,$2,'owner',true)",[org,owner]);
await pool.query('insert into client_accounts(id) values($1)',[account]);
await pool.query("insert into services values($1,'Тестовая услуга',1000,40)",[service]);
const bookingCode=`MSG-${randomBytes(8).toString('hex')}`;
await pool.query("insert into bookings(id,organization_id,booking_code,service_id,performer_id,client_account_id,client_name,booking_date,booking_time,duration_minutes,status,reschedule_count) values($1,$2,$3,$4,$5,$6,'Тестовый клиент',current_date,'10:00',40,'confirmed',0)",[booking,org,bookingCode,service,owner,account]);
await pool.query("insert into client_identity_sessions_v155 values($1,$2,null,null,'account',$3)",[randomUUID(),account,token]);
await pool.query('insert into message_center_settings_v162(organization_id,client_chat_enabled,support_enabled) values($1,true,true)',[org]);
await pool.query("insert into message_support_agents_v162(user_id,support_role,active) values($1,'agent',true)",[agent]);
await pool.query("select set_config('request.jwt.claim.sub',$1,false)",[owner]);
const seeded=await pool.connect();await seeded.query('begin');await seeded.query("select set_config('request.jwt.claim.sub',$1,true)",[owner]);
const conversation=(await seeded.query('select public.open_minuta_provider_conversation_v162($1,$2,$3) data',[org,booking,randomUUID()])).rows[0].data.conversation_id;
await seeded.query('commit');seeded.release();
const allowed=new Set(['set_minuta_message_center_settings_v162','open_minuta_provider_conversation_v162','get_minuta_message_capability_v162','list_minuta_provider_conversations_v162','get_minuta_provider_message_timeline_v162','send_minuta_provider_message_v162','mark_minuta_provider_message_read_v162','open_minuta_provider_support_v162','open_minuta_client_support_v162','get_minuta_client_message_capability_v162','list_minuta_client_conversations_v162','get_minuta_client_message_timeline_v162','send_minuta_client_message_v162','mark_minuta_client_message_read_v162','get_minuta_support_capability_v1','list_minuta_support_conversations_v1','claim_minuta_support_request_v1','resolve_minuta_support_request_v1','mark_minuta_support_message_read_v1','get_minuta_support_message_timeline_v162','send_minuta_support_message_v162']);
let loseSupportAck=true;
function html(actor){return `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/messages-center.css"><style>body{font-family:system-ui;margin:0;background:#fff5f9;color:#292429;--theme-bg:#fff5f9;--theme-surface:#fff;--theme-surface-alt:#fff5f9;--theme-ink:#292429;--theme-muted:#716873;--theme-line:#efd4e1;--theme-accent:#994066;--theme-accent-soft:#f5bbd1;--theme-accent-contrast:#292429}main{padding:24px}aside.fixture{padding:12px;background:#ffe3b2;text-align:center}@media(max-width:760px){main{padding:12px}}</style><body><aside class="fixture">ИЗОЛИРОВАННЫЙ ТЕСТ · ${actor==='operator'?'Оператор поддержки':actor==='client'?'Клиент':'Кабинет мастера'} · синтетические данные</aside><main><button type="button" id="fixtureOpenBooking">Открыть переписку по тестовой записи</button><div id="root"></div></main><script src="/messages-core.js"></script><script src="/provider-messages-center.js"></script><script src="/client-messages.js"></script><script src="/support-console.js"></script><script>
const actor=${JSON.stringify(actor)},db={rpc:async(name,parameters)=>{try{return await(await fetch('/rpc?actor='+actor,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,parameters})})).json();}catch(error){throw error;}}};
const bridge=actor==='operator'?EldionSupportConsole.createBridge({db}):actor==='client'?MinutaClientMessages.createClientBridge({db,sessionToken:${JSON.stringify(token)},bookingCode:${JSON.stringify(bookingCode)}}):MinutaProviderMessages.createProviderBridge({db,organizationId:${JSON.stringify(org)}});
const controller=MinutaProviderMessages.createMessageCenter({root:document.getElementById('root'),bridge,actorKind:actor==='operator'?'support':actor==='client'?'client':'provider',scope:'native-'+actor,canManageSettings:actor==='provider',initialConversationId:actor==='operator'?'':${JSON.stringify(conversation)}});controller.initialize();document.getElementById('fixtureOpenBooking').addEventListener('click',()=>controller.openBooking(${JSON.stringify(booking)}));
</script></html>`;}
const mime={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};
const server=http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/fixture'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html(url.searchParams.get('actor')||'provider'));return;}
 if(url.pathname==='/rpc'&&req.method==='POST'){
  const client=await pool.connect();
  try{let body='';for await(const chunk of req)body+=chunk;assert.ok(body.length<20000);const {name,parameters}=JSON.parse(body);assert.ok(allowed.has(name));
   const actor=url.searchParams.get('actor');assert.ok(['provider','client','operator'].includes(actor));
   await client.query('begin');await client.query(`set local role ${actor==='client'?'anon':'authenticated'}`);
   await client.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role',$2,true)",[actor==='provider'?owner:actor==='operator'?agent:'',actor==='client'?'anon':'authenticated']);
   const values=Object.values(parameters);const result=(await client.query(`select public.${name}(${values.map((_,i)=>'$'+(i+1)).join(',')}) data`,values)).rows[0].data;
   await client.query('commit');if(name==='open_minuta_provider_support_v162'&&loseSupportAck){loseSupportAck=false;res.setHeader('Content-Type','application/json');res.end('{"lost_ack":');return;}
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:result,error:null}));
  }catch(error){await client.query('rollback').catch(()=>{});res.setHeader('Content-Type','application/json');res.end(JSON.stringify({data:null,error:{message:error.message,code:error.code}}));}finally{client.release();}return;
 }
 const file=path.resolve(root,'.'+decodeURIComponent(url.pathname));if(!file.startsWith(root+path.sep)||!fs.existsSync(file)){res.writeHead(404).end();return;}
 res.setHeader('Content-Type',mime[path.extname(file)]||'text/plain');fs.createReadStream(file).pipe(res);
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const browser=await chromium.launch({headless:true});const errors=[];
try{
 const context=await browser.newContext();await context.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'?route.continue():route.abort());
 const provider=await context.newPage(),client=await context.newPage(),operator=await context.newPage();
 for(const page of [provider,client,operator])page.on('pageerror',e=>errors.push(e.message));
 const base=`http://127.0.0.1:${server.address().port}/fixture`;
 await provider.goto(base+'?actor=provider');await client.goto(base+'?actor=client');await operator.goto(base+'?actor=operator');
 if(errors.length)throw new Error(JSON.stringify({pageErrors:errors}));
 await client.locator('[data-message-input]').waitFor({state:'attached',timeout:4000}).catch(async()=>{throw new Error(JSON.stringify({pageErrors:errors,visible:await client.locator('body').innerText()}));});
 await provider.locator('[data-message-input]').waitFor({state:'visible'});await provider.locator('#fixtureOpenBooking').click();
 await provider.locator('[data-message-input]').waitFor({state:'visible'});
 await client.locator('[data-message-input]').fill('Вопрос клиента');await client.locator('[data-message-composer]').evaluate(form=>form.requestSubmit());
 await client.locator('[data-message-timeline]').getByText('Вопрос клиента',{exact:true}).waitFor();await provider.reload();
 await provider.locator('[data-message-timeline]').getByText('Вопрос клиента',{exact:true}).waitFor();
 await provider.locator('[data-message-input]').fill('Ответ мастера');await provider.locator('[data-message-composer]').evaluate(form=>form.requestSubmit());
 await provider.locator('[data-message-timeline]').getByText('Ответ мастера',{exact:true}).waitFor();await client.reload();await client.locator('[data-message-timeline]').getByText('Ответ мастера',{exact:true}).waitFor();

 await client.getByRole('button',{name:'Техподдержка',exact:true}).click();await client.locator('[data-message-open-support]').click();
 await client.locator('[data-message-support-text]').fill('Обращение клиента');await client.getByRole('button',{name:'Передать человеку',exact:true}).click();
 await client.locator('[data-message-support-dialog]').waitFor({state:'hidden'});await client.locator('[data-message-timeline]').getByText('Обращение клиента',{exact:true}).waitFor();
 await provider.reload();await provider.locator('[data-message-timeline]').getByText('Ответ мастера',{exact:true}).waitFor();
 await provider.getByRole('button',{name:'Техподдержка',exact:true}).click();
 assert.equal(await provider.locator('[data-message-conversation]').count(),0,'provider must not see the customer support request');
 await operator.reload();await operator.locator('[data-message-conversation]').first().click();
 await operator.locator('[data-message-timeline]').getByText('Обращение клиента',{exact:true}).waitFor();
 await operator.getByRole('button',{name:'Взять в работу',exact:true}).click();
 await operator.locator('[data-message-input]').fill('Личный ответ клиенту');await operator.locator('[data-message-composer]').evaluate(form=>form.requestSubmit());
 await operator.locator('[data-message-timeline]').getByText('Личный ответ клиенту',{exact:true}).waitFor();
 await client.reload();await client.locator('[data-message-timeline]').getByText('Ответ мастера',{exact:true}).waitFor();
 await client.getByRole('button',{name:'Техподдержка',exact:true}).click();await client.locator('[data-message-conversation]').first().click();
 await client.locator('[data-message-timeline]').getByText('Личный ответ клиенту',{exact:true}).waitFor();
 const history=await pool.connect();await history.query('begin');await history.query("select set_config('request.jwt.claim.sub',$1,true)",[owner]);
 for(let i=0;i<110;i++)await history.query('select public.send_minuta_provider_message_v162($1,$2,$3)',[conversation,randomUUID(),'История '+i]);
 await history.query('commit');history.release();
 await provider.reload();await provider.locator('[data-message-timeline]').getByText('История 109',{exact:true}).waitFor();
 assert.equal(await provider.locator('[data-message-timeline]').getByText('Вопрос клиента',{exact:true}).count(),0);
 await provider.locator('[data-message-older]').click();await provider.locator('[data-message-timeline]').getByText('Вопрос клиента',{exact:true}).waitFor();
 async function settings(clientEnabled,supportEnabled){
  await provider.locator('[data-message-enable]').click();await provider.locator('[data-message-settings-client]').setChecked(clientEnabled);
  await provider.locator('[data-message-settings-support]').setChecked(supportEnabled);await provider.locator('[data-message-settings-submit]').click();
  await provider.locator('[data-message-settings-dialog]').waitFor({state:'hidden'});
 }
 await settings(false,false);await provider.locator('[data-message-composer]').waitFor({state:'hidden'});await provider.getByText('Переписка выключена',{exact:true}).waitFor();
 await settings(false,true);await provider.locator('[data-message-kind="support"][aria-pressed="true"]').waitFor();
 await settings(true,true);
 for(const width of [390,760,1440]){
  for(const page of [provider,operator])await page.setViewportSize({width,height:1000});
  await provider.getByRole('button',{name:'Техподдержка',exact:true}).click();await provider.locator('[data-message-open-support]').click();
  await provider.locator('[data-message-support-text]').fill('Помощь '+width);await provider.getByRole('button',{name:'Передать человеку',exact:true}).click();
  if(width===390){await provider.locator('[data-message-support-error]').waitFor({state:'visible'});await provider.getByRole('button',{name:'Передать человеку',exact:true}).click();}
  await provider.locator('[data-message-support-dialog]').waitFor({state:'hidden'});
  await operator.reload();await operator.locator('[data-message-conversation]').first().click();await operator.getByRole('button',{name:'Взять в работу',exact:true}).click();
  await operator.locator('[data-message-input]').waitFor({state:'visible'});await operator.locator('[data-message-input]').fill('Ответ поддержки '+width);await operator.locator('[data-message-composer]').evaluate(form=>form.requestSubmit());
  await operator.locator('[data-message-timeline]').getByText('Ответ поддержки '+width,{exact:true}).waitFor();
  assert.equal(await operator.locator('[data-message-timeline] li').filter({hasText:'Помощь '+width}).getAttribute('data-author'),'client');
  await provider.reload();await provider.getByRole('button',{name:'Техподдержка',exact:true}).click();await provider.locator('[data-message-conversation]').first().click();
  await provider.locator('[data-message-timeline]').getByText('Ответ поддержки '+width,{exact:true}).waitFor();
  for(const [actor,page] of [['provider',provider],['operator',operator]]){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:path.join(output,`${actor}-${width}.png`),fullPage:true});}
  await operator.getByRole('button',{name:'Завершить обращение',exact:true}).click();await operator.locator('[data-message-composer]').waitFor({state:'hidden'});
 }
 assert.equal((await pool.query('select count(*)::int n from message_support_requests_v162 where organization_id=$1',[org])).rows[0].n,4,'lost acknowledgement created a duplicate support request');
 assert.deepEqual(errors,[]);console.log('PASS: client/provider and requester/operator browser exchange through native PostgreSQL; lost-ACK deduplication, booking-entry acknowledgement, client support context, long-history pagination, independent settings, closed composer, 390/760/1440, no external requests');
}finally{await browser.close();await new Promise(ok=>server.close(ok));await pool.end();}
