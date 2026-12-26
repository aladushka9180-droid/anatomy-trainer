import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { serveNativeClientCaptureFixture, appRoot, ids } from './native-client-capture-fixture.mjs';

const require=createRequire(import.meta.url);
const {chromium}=require('playwright'),sharp=require('sharp');
const output=resolve(appRoot,'help/images/native-client');
mkdirSync(output,{recursive:true});
const allKeys=['booking-confirmation','telegram-connected','contact-specialist'];
const captureKeys=(process.env.NOVICE_CAPTURE_KEYS||allKeys.join(',')).split(',');
assert.ok(captureKeys.every(key=>allKeys.includes(key)),'Known capture keys');
const previous=captureKeys.length<allKeys.length?JSON.parse(readFileSync(resolve(output,'novice-capture-manifest.json'),'utf8')):null;
const reused=previous?previous.captures.filter(capture=>!captureKeys.includes(capture.key)):[];
const sdkFile=resolve(process.env.NOVICE_TELEGRAM_SDK||resolve(appRoot,'../outputs/native-client/sdk/telegram-widget-22.js'));
const sdkBytes=readFileSync(sdkFile),sdkProof=JSON.parse(readFileSync(resolve(dirname(sdkFile),'telegram-widget-22-provenance.json'),'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
assert.equal(hash(sdkBytes),sdkProof.sha256);assert.equal(sdkProof.status,200);
assert.equal(sdkProof.url,'https://telegram.org/js/telegram-widget.js?22');
const fixture=await serveNativeClientCaptureFixture({novice:true});
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
assert.ok(existsSync(edge),'Edge installation');
const browser=await chromium.launch({headless:true,executablePath:edge});
const manifest={complete:false,kind:'original-native-client-ui-on-isolated-fictional-responses',theme:'pink-porcelain',liveVerified:false,domModified:false,cssModified:false,productionRequests:0,externalNetworkRequests:0,telegramAuthorizationInvoked:false,fixtureClock:'2026-10-05T07:00:00Z',sdk:{...sdkProof,requestsThisRun:0,localOriginalSdkCacheReused:true},captures:[],blockedExternalRequests:[],sources:{},limitations:['Screenshots use unmodified local client UI and fictional in-memory fixture responses. No real booking, login, Telegram authorization, reminder delivery or conversation was executed. Connected state comes from auth-config fixture response.']};
manifest.currentRunCaptureKeys=captureKeys;
manifest.captures.push(...reused);
if(reused.length)manifest.reusedCaptureProof={harnessSources:previous.harnessSources,sources:previous.sources,captures:reused.map(({src,sha256})=>({src,sha256})),reason:'Only the contact-specialist crop top padding changed; other six screenshots are retained from the immediately preceding successful run.'};
async function capture(page,key,selector,width,articles,note,contextSelectors=[],topPadding=12){
 if(!captureKeys.includes(key))return;
 const element=page.locator(selector);await element.waitFor({state:'visible'});await element.scrollIntoViewIfNeeded();
 await page.waitForTimeout(180);await page.evaluate(()=>document.fonts.ready);
 assert.equal(await page.locator('body').evaluate(e=>e.scrollWidth<=innerWidth+1),true,'No horizontal overflow');
 assert.equal(await page.locator('body').getAttribute('data-client-theme'),'pink-porcelain');
 const clip=await page.evaluate(({selectors,topPadding})=>{
  const boxes=selectors.map(selector=>document.querySelector(selector).getBoundingClientRect());
  const left=Math.max(0,Math.floor(Math.min(...boxes.map(box=>box.left))+scrollX-12));
  const top=Math.max(0,Math.floor(Math.min(...boxes.map(box=>box.top))+scrollY-topPadding));
  const right=Math.min(document.documentElement.scrollWidth,Math.ceil(Math.max(...boxes.map(box=>box.right))+scrollX+12));
  const bottom=Math.min(document.documentElement.scrollHeight,Math.ceil(Math.max(...boxes.map(box=>box.bottom))+scrollY+12));
  return {x:left,y:top,width:right-left,height:bottom-top};
 },{selectors:[selector,...contextSelectors],topPadding});
 assert.ok(clip.height>=100,'Comfortable native fragment height');
 const png=await page.screenshot({fullPage:true,clip,animations:'disabled'});
 const webp=await sharp(png).webp({lossless:true,effort:6}).toBuffer();
 assert.deepEqual(await sharp(png).ensureAlpha().raw().toBuffer(),await sharp(webp).ensureAlpha().raw().toBuffer());
 const file=`novice-${key}-${width}.webp`;writeFileSync(resolve(output,file),webp);
 const meta=await sharp(webp).metadata();manifest.captures.push({key,src:'images/native-client/'+file,viewportWidth:width,width:meta.width,height:meta.height,sha256:hash(webp),selector,contextSelectors,nativePadding:{top:topPadding,right:12,bottom:12,left:12},articleSlugs:articles,note,kind:'screenshot',pixelPreserving:true});
}
try{
 for(const width of [390,760,1440]){
  const context=await browser.newContext({viewport:{width,height:1100},timezoneId:'Europe/Samara',serviceWorkers:'block'});
  await context.route('**/*',route=>{
   const u=new URL(route.request().url());
   if(u.origin===fixture.origin)return route.continue();
   if(u.href===sdkProof.url&&route.request().method()==='GET')return route.fulfill({status:200,contentType:sdkProof.contentType,body:sdkBytes});
   manifest.blockedExternalRequests.push({method:route.request().method(),origin:u.origin,path:u.pathname});return route.abort();
  });
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.clock.install({time:new Date(manifest.fixtureClock)});
  await page.goto(fixture.origin+'/minuta-online-booking/index.html?org=local-client-fixture');
  await page.locator('[data-service]').first().click();
  await page.locator('[data-date="2026-10-07"]').click();
  await page.locator('#timeHours [data-time="14:00"]').click();
  await page.locator('#clientName').fill('Клиент · пример');
  await page.locator('#clientPhone').fill('70000000000');
  await page.locator('#dataConsent').check();
  await page.locator('#submitBooking').click();
  await page.locator('#success').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('#telegramConnect')?.dataset.telegramAuthState==='connected');
  await capture(page,'booking-confirmation','.success-actions',width,['book-online'],'Native actions after a booking confirmation: calendar, My bookings, booking management and another booking. Actual page pixels with 12px surrounding context.');
  await page.goto(fixture.origin+'/minuta-online-booking/booking.html?theme=pink-porcelain#token='+ids.token);
  await page.locator('#manageContent').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('#manageTelegramConnect')?.dataset.telegramAuthState==='connected');
  assert.equal((await page.locator('#manageTelegramConnect [data-telegram-auth-title]').innerText()).trim(),'Telegram подключён');
  assert.match(await page.locator('#manageDate').innerText(),/7 октября 2026/);
  assert.match(await page.locator('#manageTime').innerText(),/14:00/);
  manifest.fixtureAppointment={date:'2026-10-07',time:'14:00',timezone:'Europe/Samara',changeDeadline:'2026-10-07T02:00:00+04:00'};
  await capture(page,'telegram-connected','#manageTelegramConnect',width,['connect-telegram','client-reminder'],'Original Telegram connected status with the complete adjacent collapsed data-rights section to keep every crop at least 100px high without cutting neighbouring controls; no authorization or reminder delivery was executed.',['#clientDataRights']);
  await page.goto(fixture.origin+'/minuta-online-booking/my-bookings.html');
  await page.locator('#clientBookingsCard').waitFor({state:'visible'});
  const messages=page.locator('#clientBookingsList a').filter({hasText:/^Сообщения$/});
  await messages.waitFor({state:'visible'});assert.match(await messages.getAttribute('href'),/messages\.html\?booking=EXAMPLE-CLIENT$/);
  manifest.messagesButtonText=(await messages.innerText()).trim();
  await capture(page,'contact-specialist','.client-booking-actions',width,['contact-specialist'],'Native My bookings actions and one Сообщения button. Original 16px internal top padding, 12px external side and bottom padding; no cut-off price text. No conversation was opened or sent.',[],0);
  assert.deepEqual(errors,[],'Native page errors');await context.close();
 }
 assert.deepEqual(fixture.unsupported,[],'Fixture unsupported requests');
 assert.deepEqual(fixture.blockedMutations,[],'Unexpected fixture writes');
 assert.equal(fixture.requests.some(r=>/\/(?:authorize|otp|token)(?:\/|$)/.test(r.path)),false);
 if(previous)for(const [file,sha256]of Object.entries(previous.sources))assert.equal(fixture.servedSourceHashes[file],sha256,'Unchanged native source for reused screenshots: '+file);
 assert.equal(manifest.captures.length,9);manifest.complete=true;
}finally{
 manifest.sources=fixture.servedSourceHashes;
 manifest.requests=fixture.requests;manifest.unsupported=fixture.unsupported;manifest.blockedMutations=fixture.blockedMutations;
 manifest.discardedTelemetry=fixture.discardedTelemetry;
 manifest.harnessSources=Object.fromEntries(['help/tools/capture-novice-client.mjs','help/tools/native-client-capture-fixture.mjs'].map(f=>[f,hash(readFileSync(resolve(appRoot,f)))]));
 writeFileSync(resolve(output,'novice-capture-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 await browser.close();await new Promise(resolve=>fixture.server.close(resolve));
}
console.log(JSON.stringify({captures:manifest.captures.length,capturedThisRun:captureKeys.length*3,output:'help/images/native-client',messagesButtonText:manifest.messagesButtonText,externalNetworkRequests:0,liveVerified:false}));
