// Isolated UI only. Synthetic transport and identities, no external scripts, storage or RPC.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const {chromium} = await import(process.env.MINUTA_PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href : 'playwright');
const browser = await chromium.launch({headless:true});
try {
  const ctx = await browser.newContext({serviceWorkers:'block', viewport:{width:1100,height:840}});
  const page = await ctx.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await ctx.route('**/*', route => route.request().url() === 'https://messages.invalid/'
    ? route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'}) : route.abort());
  await page.goto('https://messages.invalid/');
  for (const name of ['messages-core.js','provider-messages-center.js','client-messages.js','support-console.js']) {
    await page.addScriptTag({content:readFileSync(new URL('../'+name,import.meta.url),'utf8')});
  }
  await page.addStyleTag({content:readFileSync(new URL('../messages-center.css',import.meta.url),'utf8')});
  await page.evaluate(() => {
    const api = MinutaProviderMessages, root = document.querySelector('main');
    const el = key => root.querySelector('[data-message-'+key+']');
    const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
    const a = {id:'a',kind:'client',title:'Тест А',booking:{booking_code:'code-a',booking_id:'id-a'},
      can_send:true,unread_count:0,updated_at:'2026-12-27T00:00:00Z'};
    const b = {...a,id:'b',title:'Тест Б',booking:{booking_code:'code-b',booking_id:'id-b'}};
    const enter = node => node.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    let mountId = 0;
    async function mount(role='provider') {
      window.controller?.destroy();
      const state = {rows:[a,b],sent:[],calls:[],cards:[]};
      const db = {rpc:async (name,p) => {
        if (name !== 'open_minuta_client_support_v162') throw Error('unexpected RPC');
        state.calls.push(p);
        if (state.hold) await new Promise(resolve => { state.release=resolve; });
        if (state.success) return {data:{conversation_id:'ticket'}};
        throw Error('lost acknowledgement');
      }};
      const adapter = MinutaClientMessages.createClientBridge({db,sessionToken:'a'.repeat(64)});
      const bridge = {
        capability:async () => ({enabled:true,support_enabled:true}),
        listConversations:async () => {
          if (state.delay) await new Promise(resolve => {state.finish=resolve;});
          return {items:state.rows};
        },
        timeline:async () => ({items:[]}),
        openSupport:x=>adapter.openSupport(x),
        proposeAction:async x=>{state.cards.push(x);return {action_id:'card'};},
        send:async x=>{
          state.sent.push(x);
          return {...x,id:'m'+state.sent.length,sequence:state.sent.length,kind:'human',author_kind:role,created_at:a.updated_at};
        }
      };
      const controller=api.createMessageCenter({root,actorKind:role,bridge,scope:'review-'+(++mountId)});
      Object.assign(window,{state,controller});
      await controller.initialize();
    }
    const select = id => root.querySelector('[data-message-conversation="'+id+'"]').click();
    const support = id => {
      controller.select(id);
      root.querySelector('[data-message-kind=support]').click();
      el('open-support').click();
    };
    Object.assign(window,{mount,select,support,enter,el,pause,a,b});
  });
  const result = await page.evaluate(async () => {
    const out = {};
    const submit = async () => {el('support-form').requestSubmit();await pause(10);};
    const close = () => el('support-dialog').querySelector('footer [data-message-dialog-close]').click();
    await mount('client');
    support('a');
    el('support-text').value='A';await submit();close();
    support('b');
    const leaked=el('support-text').value;
    await submit();
    el('support-text').value='B';await submit();close();
    support('a');
    const restored=el('support-text').value;
    await submit();close();
    const calls=state.calls;
    out.support=[leaked,restored,calls.map(x=>[x.p_booking_code,x.p_message]),
      calls[0].p_request_id===calls.at(-1).p_request_id,calls[0].p_request_id!==calls[1].p_request_id];
    await mount('client');
    support('a');el('support-text').value='draft';close();support('b');
    out.cancel=[el('support-text').value,state.calls.length];close();
    support('a');out.cancel.push(el('support-text').value);
    el('support-text').value='frozen';controller.select('b');await submit();
    out.frozen=state.calls.map(x=>x.p_booking_code);close();
    state.rows=[a,{...b,booking:null}];await controller.reload();
    support('b');out.noCode=el('support-text').value;close();
    await mount('client');
    state.hold=true;state.success=true;support('a');el('support-text').value='first';await submit();close();
    support('b');el('support-text').value='second';state.release();await pause(20);
    out.lateSupport=[el('support-dialog').open,el('support-text').value,el('support-form').querySelector('[type=submit]').disabled];
    await mount();
    const propose=()=>document.querySelector('[data-message-propose=propose_time]').click();
    const date=el('action-date'),time=el('action-time');
    propose();date.value='2027-01-21';time.value='09:17';
    el('confirm-dialog').querySelector('footer [data-message-dialog-close]').click();
    select('b');propose();
    const blank=[date.value,time.value];
    el('confirm-form').requestSubmit();await pause(10);
    if (!el('confirm-dialog').open) propose();
    date.value='2027-01-22';time.value='11:20';el('confirm-form').requestSubmit();await pause(10);
    out.time=[blank,state.cards.map(x=>[x.conversationId,x.bookingCode,x.payload.target_date,x.payload.target_time])];
    out.search=[];
    for (const mode of ['both','vanish','appear','during','during-vanish','during-appear']) {
      await mount();
      if (mode.endsWith('appear')) {state.rows=[b];await controller.reload();}
      el('search').value='Тест';el('search').dispatchEvent(new Event('input'));
      if (mode.startsWith('during')) {
        state.delay=true;await pause(350);
        if (!state.finish) throw Error('debounced search did not start');
      }
      select('b');el('input').value='draft-B';
      state.rows=mode.endsWith('vanish')?[a]:[a,b];
      if (state.finish) state.finish();
      await pause(370);
      out.search.push([mode,controller.snapshot().selectedId,el('input').value]);
    }
    await mount();
    async function lateComposition() {
      const old=el('input');
      old.focus();old.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
      state.rows=[b];await controller.reload();
      old.value='late-A';
      old.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',isComposing:true,data:'late-A'}));
      old.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'late-A'}));
    }
    await lateComposition();
    enter(el('input'));await pause(10);
    out.late=state.sent.map(x=>x.conversation_id);
    await mount();
    controller.select('b');el('input').value='preserve B';controller.select('a');
    el('input').value='preserve A';
    await lateComposition();
    out.drafts=[el('input').value];
    state.rows=[a,b];await controller.reload();
    if (!controller.select('a')) throw Error('A unavailable after reload');
    out.drafts.push(el('input').value);

    const item={message_id:'m',sequence:1,entry_kind:'message',sender_role:'owner',body:'marker',created_at:a.updated_at};
    const accepts=(envelope,row)=>{
      try {return MinutaProviderMessages.normalizeTimelineEnvelope({...envelope,items:[{...item,...row}]},'a').items[0].conversation_id==='a';}
      catch {return false;}
    };
    out.alias=[accepts({},{}),accepts({conversation:'a'},{conversation:'a'}),
      accepts({},{conversation:'b'}),accepts({conversation:'b'},{}),
      accepts({},{conversation_id:'a',conversation:'b'}),accepts({conversation_id:'a',conversation:'b'},{}),
      accepts({},{conversation_id:'b',conversation:'a'})];
    out.receipts=[];
    for (const alias of [undefined,'a','b']) {
      try {MinutaMessagesCore.checkSendReceipt({conversation_id:'a',conversation:alias,client_request_id:'r'},'a','r');out.receipts.push(true);}
      catch {out.receipts.push(false);}
    }
    out.adapters=[];
    for (const conversation of ['a','b']) {
      const db={rpc:async (_,p)=>({data:{...item,conversation_id:'a',conversation,client_request_id:p.p_request_id}})};
      for (const adapter of [MinutaProviderMessages.createProviderBridge({db,organizationId:'org'}),
        MinutaClientMessages.createClientBridge({db,sessionToken:'a'.repeat(64)}),EldionSupportConsole.createBridge({db})]) {
        const core=MinutaMessagesCore, outbox=core.createOutbox(), entry=outbox.queue('a','marker','client');
        await core.sendOutboxEntry({entry,outbox,send:p=>adapter.send(p)});
        out.adapters.push(outbox.list().length);
      }
    }
    return out;
  });
  // Chromium IME pipeline and a second independent, normal composition in B.
  const cdp=await ctx.newCDPSession(page);
  await page.evaluate(async()=>{await mount();el('input').focus();});
  const compose = text => cdp.send('Input.imeSetComposition',{text,selectionStart:text.length,selectionEnd:text.length});
  await compose('に');
  const before=await page.evaluate(()=>el('input').value);
  await page.evaluate(async()=>{state.rows=[b];await controller.reload();});
  await cdp.send('Input.insertText',{text:'日本'});
  await page.keyboard.press('Enter');
  result.native=await page.evaluate(()=>[el('input').value,state.sent.map(x=>x.conversation_id)]);
  await page.locator('[data-message-input]').focus();
  await compose('ほ');
  await cdp.send('Input.insertText',{text:'本'});
  await page.keyboard.press('Enter');
  result.localIME=await page.evaluate(()=>state.sent.map(x=>[x.conversation_id,x.body]));
  console.log(JSON.stringify({version:browser.version(),before,result,errors}));
  assert.deepEqual(errors,[]);
  assert.equal(before,'に');
  assert.deepEqual(result.support,['','A',[['code-a','A'],['code-b','B'],['code-a','A']],true,true]);
  assert.deepEqual(result.cancel,['',0,'draft']);
  assert.equal(result.noCode,'');
  assert.deepEqual(result.frozen,['code-a']);
  assert.deepEqual(result.lateSupport,[true,'second',false]);
  assert.deepEqual(result.time,[['',''],[['b','id-b','2027-01-22','11:20']]]);
  for (const [mode,selected,draft] of result.search) assert.deepEqual([selected,draft],['b','draft-B'],mode);
  assert.deepEqual(result.drafts,['preserve B','preserve A']);
  assert.deepEqual(result.late,[]);
  assert.deepEqual(result.native,['',[]]);
  assert.deepEqual(result.localIME,[['b','本']]);
  assert.deepEqual(result.alias,[true,true,false,false,false,false,false]);
  assert.deepEqual(result.receipts,[true,true,false]);
  assert.deepEqual(result.adapters,[0,0,0,1,1,1]);
  console.log('PASS review 1–5');
} finally { await browser.close(); }
