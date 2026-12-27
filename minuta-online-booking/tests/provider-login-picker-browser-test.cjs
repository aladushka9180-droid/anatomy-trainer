const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require(process.env.MINUTA_PLAYWRIGHT_PACKAGE||'playwright');
const root=process.env.LOGIN_ROOT||path.join(__dirname,'..');
const base='https://provider.fixture.invalid/';
const config="window.MINUTA_CONFIG={supabaseUrl:'https://clients.invalid',supabaseKey:'synthetic',socialAuthProviders:{telegram:true}};const noopDb=new Proxy(function(){},{get(t,k){if(window.mockDb?.[k])return window.mockDb[k];if(k==='then')return (ok)=>ok({data:[],error:null});return noopDb},apply(){return noopDb}});window.supabase={createClient:()=>noopDb}";
const mime={'.html':'text/html','.css':'text/css','.js':'application/javascript','.svg':'image/svg+xml','.webmanifest':'application/manifest+json','.png':'image/png','.webp':'image/webp','.jpg':'image/jpeg','.jpeg':'image/jpeg','.ico':'image/x-icon','.woff2':'font/woff2','.woff':'font/woff','.gif':'image/gif'};

(async()=>{
 const browser=await chromium.launch({headless:true,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 try{
 for(const width of [390,760,1440]){
 const ctx=await browser.newContext({viewport:{width,height:820},locale:'ru-RU',serviceWorkers:'block',reducedMotion:'reduce'});
 const errors=[];
 await ctx.routeWebSocket('**/*',ws=>ws.close());
 await ctx.route('**/*',async r=>{
  const u=new URL(r.request().url()),name=u.pathname.slice(1);
  if(!u.href.startsWith(base)||r.request().method()!=='GET'||!/^[\w/-]+\.[\w]+$/.test(name)||!mime[path.extname(name)])return r.abort();
  let body;
  try{body=name==='config.js'?config:fs.readFileSync(path.join(root,name));}catch{return r.abort()}
  if(name==='provider.js')body=body.toString().replace(/startProviderSession\(\);\s*initializePhoneAuth\(\);\s*initializeSocialAuth\(\);\s*$/,'window.readyAudit=true;');
  return r.fulfill({body,contentType:mime[path.extname(name)]});
 });
 const p=await ctx.newPage();p.setDefaultTimeout(5000);
 p.on('pageerror',e=>{errors.push(e.message);console.log(e.stack?.slice(0,350))});
 const shot=async label=>{if(process.env.LOGIN_SHOTS)await p.screenshot({path:path.join(process.env.LOGIN_SHOTS,'after'+'-'+width+'-'+label+'.png'),animations:'disabled'})};
 await p.goto(base+'provider.html',{waitUntil:'domcontentloaded'});
 await p.evaluate(async()=>{
  if(!window.readyAudit)throw Error('bootstrap');
  window.signedOut=0;
  window.mockDb={auth:{signOut:async()=>{signedOut++}},rpc:async()=>({data:[]})};
  applyDisplayPreferences();finishProviderBoot();document.body.dataset.providerTheme='sage';document.body.dataset.providerLayout='capsule';
  window.mockDb.auth.getUser=async()=>({data:{user:currentUser}});
  window.mockDb.auth.getSession=async()=>({data:{session:{user:currentUser}}});
  synchronizeProvider=async()=>{};
  startLiveUpdates=()=>{};
  window.MinutaProviderOnboarding=undefined;
  providerRecentLogins('telegram');
  await handleSession({user:{id:'synthetic',email:'master@example.test'},expires_at:Math.floor(Date.now()/1000)+3600},{accessVerified:true});
  if(providerSessionTrust!=='verified')throw Error('not verified');
  if (localStorage.getItem(providerRecentKey)!==JSON.stringify(['master@example.test','telegram'])) throw Error('login not saved');
  $('#loginPassword').value='fixture-only';
  $('#dashboard').hidden=false;$('#authCard').hidden=true;$('#accountEmail').textContent=currentUser.email;
  await loadProviderGuidance();
  document.body.dataset.providerTheme='sage';document.body.dataset.providerLayout='capsule';
  setProviderViewImmediate('services');setWritesAllowed(true);renderOwnServices();
 });
 const mobile=p.locator('.provider-mobile-nav [data-provider-view=more]');
 const small=await mobile.isVisible();
 if(small)await mobile.click();
 await p.waitForTimeout(300);
 console.log(width,await p.locator(small?'#mobileLogoutButton':'#logoutButton').boundingBox(),await p.evaluate(()=>document.documentElement.scrollWidth));
 await shot('menu');
 assert.equal(small,width<=760);
 const exit=p.locator(small?'#mobileLogoutButton':'#logoutButton');
 const box=await exit.boundingBox();
 assert.ok(box && box.y>=0 && box.y+box.height<=820 && box.height>=44 && box.width>=44,'exit target');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 if(small){
   await p.locator('#cabinetSectionsSearchInput').waitFor();
   assert.equal(await p.locator('#mobileAccount').textContent(),'ma•••@example.test');
 }else{
   assert.equal(await p.locator('.provider-brand #logoutButton').count(),0);
   assert.equal(await p.locator('.provider-sidebar .provider-user + #logoutButton').count(),1);
   for(const height of [820,480]){
     await p.setViewportSize({width,height});
     const menu=p.locator('.sidebar-scroll');
     const button=await exit.boundingBox(),card=await p.locator('.provider-user').boundingBox();
     assert.ok(button.height>=44 && button.y+button.height<=height && button.y+button.height>=height-45);
     assert.ok(card.y>=0 && card.y+card.height<=button.y && button.y-card.y-card.height<=12);
     assert.ok(await menu.evaluate(el=>el.scrollHeight>el.clientHeight));
     await menu.evaluate(el=>{el.scrollTop=el.scrollHeight});
     assert.ok(await menu.evaluate(el=>el.scrollTop>0));
     assert.deepEqual(await exit.boundingBox(),button);
     assert.deepEqual(await p.locator('.provider-user').boundingBox(),card);
   }
   await p.setViewportSize({width,height:820});
 }
 await p.evaluate(()=>{offlineBookingQueue=[{id:'offline'}]});
 let warned=false;
 p.once('dialog',async dialog=>{warned=dialog.message().includes('несинхронизированных');await dialog.dismiss()});
 await exit.click();
 assert.ok(warned && await exit.isVisible());
 assert.equal(await p.evaluate(()=>signedOut),0);
 await p.evaluate(()=>{offlineBookingQueue=[]});
 await exit.click();
 await p.locator('#loginForm').waitFor();
 await shot('login');
 await p.waitForFunction(()=>window.signedOut===1);
 assert.equal(await p.evaluate(()=>providerMobileMoreIsOpen()||document.body.style.position==='fixed'),false);
 assert.equal(await p.locator('#loginPassword').inputValue(),'');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 assert.deepEqual(await p.evaluate(()=>JSON.parse(localStorage.getItem(providerRecentKey))),['master@example.test','telegram']);
 await p.reload({waitUntil:'domcontentloaded'});
 await p.evaluate(async()=>{await handleSession(null);});
 const recent=p.locator('#providerRecentLogins');
 assert.equal(await recent.locator('div').count(),2);
 await recent.getByText('ma•••@example.test',{exact:true}).click();
 assert.equal(await p.locator('#loginEmail').inputValue(),'master@example.test');
 assert.equal(await p.locator('#loginPassword').inputValue(),'');
 assert.equal(await p.evaluate(()=>document.activeElement.id),'loginPassword');
 await p.evaluate(()=>{window.socialClick=false;document.querySelector('[data-social-auth-provider=telegram][data-social-auth-login]').addEventListener('click',e=>{e.stopImmediatePropagation();window.socialClick=true},{capture:true})});
 await recent.getByText('Telegram',{exact:true}).click();
 assert.equal(await p.evaluate(()=>window.socialClick),true);
 await recent.locator('button[aria-label]').first().click();
 assert.equal(await p.locator('#loginEmail').inputValue(),'');
 assert.deepEqual(await p.evaluate(()=>providerRecentLogins()),['telegram']);
 await recent.locator('button[aria-label]').first().click();
 assert.ok(await recent.isHidden());
 assert.equal(await p.evaluate(()=>localStorage.getItem(providerRecentKey)),null);
 assert.deepEqual(errors,[]);
 await ctx.close();
 console.log('PASS',width);
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
