// Synthetic controller only. Fulfil the whole origin in memory, including page source.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const {chromium} = await import(process.env.MINUTA_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const browser = await chromium.launch({headless:true});
try {
  const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  const page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await context.route('**/*', route => route.request().url() === 'https://messages.invalid/'
    ? route.fulfill({contentType:'text/html',body:'<!doctype html><main id="root"></main>'}) : route.abort());
  await page.goto('https://messages.invalid/');
  for (const name of ['messages-core.js','provider-messages-center.js','client-messages.js','support-console.js']) {
    await page.addScriptTag({content:readFileSync(new URL('../'+name,import.meta.url),'utf8')});
  }
  const result = await page.evaluate(async () => {
    const api = MinutaProviderMessages, core = MinutaMessagesCore, root = document.getElementById('root');
    const find = key => root.querySelector('[data-message-'+key+']');
    const tick = () => new Promise(resolve => setTimeout(resolve,10));
    const receipts = [], sent = [], rows = ['a','b'].map(id => ({
      id,kind:'client',title:'Тест',subtitle:'Услуга',unread_count:2,can_send:true,
      updated_at:new Date().toISOString(),booking:{booking_id:'id-'+id,booking_code:'code-'+id}
    }));
    const bridge = {
      capability:async () => ({enabled:true}),
      listConversations:async () => ({items:rows}),
      timeline:async ({conversationId}) => ({items:[{id:'m-'+conversationId,conversation_id:conversationId,
        kind:'human',sequence:2,author_kind:'client',body:'M',created_at:new Date().toISOString()}]}),
      markRead:async ({conversationId}) => {receipts.push(conversationId);},
      send:async payload => {
        sent.push(payload.conversation_id);
        return {...payload,id:'response',sequence:3,kind:'human',author_kind:'provider',created_at:new Date().toISOString()};
      }
    };
    const controller = api.createMessageCenter({root,bridge,scope:'regression'});
    await controller.initialize();
    const before = receipts.length;
    find('conversation').click();
    await tick();
    const after = receipts.length;
    find('input').value = 'only A';
    controller.select('b');
    const other = find('input').value;
    find('input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
    controller.select('a');
    const restored = find('input').value;
    find('input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true}));
    find('input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',repeat:true}));
    await tick();
    const unsolicited = sent.length;
    find('composer').requestSubmit();
    await tick();
    let release;
    bridge.openConversation = async ({bookingCode}) => {
      if (bookingCode === 'id-a') await new Promise(resolve => {release=resolve;});
      return {conversation_id:bookingCode.slice(3)};
    };
    const first = controller.openBooking('id-a');
    await controller.openBooking('id-b');
    release();
    await first;
    const target = controller.snapshot().selectedId;
    await controller.openBooking('id-missing');
    const disabled = find('input').disabled;
    controller.destroy();

    const item = {entry_kind:'message',message_id:'message',sequence:1,sender_role:'owner',
      created_at:new Date().toISOString(),action:{action_id:'card',action_type:'send_address',
        state:'proposed',payload:{body:'x'.repeat(2000)}}};
    const action = api.normalizeTimelineEnvelope({items:[item]},'a').items[0].action;
    let rejected = 0;
    try { api.normalizeTimelineEnvelope({conversation_id:'b',items:[item]},'a'); } catch { rejected++; }
    const db = {rpc:async () => ({data:{message_id:'m',sent_at:new Date().toISOString(),
      conversation_id:'a',client_request_id:crypto.randomUUID(),sequence:3}})};
    for (const adapter of [
      api.createProviderBridge({db,organizationId:'test'}),
      MinutaClientMessages.createClientBridge({db,sessionToken:'e'.repeat(64)}),
      EldionSupportConsole.createBridge({db})
    ]) {
      try { await adapter.send({conversation_id:'a',client_request_id:crypto.randomUUID(),body:'M'}); }
      catch (error) { if (error.message === 'message_ack_unconfirmed') rejected++; }
    }
    const queue = core.createOutbox({storage:sessionStorage,scope:'queue'});
    for (let i=1;i<=100;i++) queue.queue('a',String(i),'provider',false);
    let full = false;
    try { queue.queue('b','101','provider',false); } catch (error) { full = error.message === 'message_outbox_full'; }
    const ids = queue.list().map(x => x.client_request_id);
    queue.update(ids[0],{status:'sending'});
    queue.update(ids[1],{status:'checking'});
    const hydrated = core.createOutbox({storage:sessionStorage,scope:'queue'}).list();
    return {before,after,other,restored,unsolicited,sent,target,disabled,card:action?.id,length:action?.summary.length,
      rejected,full,count:hydrated.length,first:hydrated[0].body,last:hydrated.at(-1).body,
      interrupted:hydrated.slice(0,2).every((x,i) => x.lost_ack && x.status === 'failed' && ids[i] === x.client_request_id)};
  });
  assert.deepEqual(errors,[]);
  assert.deepEqual(result,{before:0,after:1,other:'',restored:'only A',unsolicited:0,sent:['a'],target:'b',
    disabled:true,card:'card',length:2000,rejected:4,full:true,count:100,first:'1',last:'100',interrupted:true});
  console.log('PASS messages: mobile read, draft, IME, late booking, metadata, card, receipts, quota and restart');
} finally { await browser.close(); }
