const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const out=process.argv[2],{chromium}=require(require.resolve('playwright-core',{paths:[process.argv[3]]}));
(async()=>{
 const browser=await chromium.launch({headless:true}),results=[],errors=[];
 try{
 const page=await browser.newPage({viewport:{width:360,height:640},locale:'ru-RU',timezoneId:'UTC'});
 page.on('pageerror',err=>errors.push(err.message));
 await page.route(/.*/,r=>r.abort());
 await page.evaluate(()=>{let i=0;if(!crypto.randomUUID)Object.defineProperty(crypto,'randomUUID',{value:()=>'01234567-1234-4321-8123-12345678901'+(++i)})});
 await page.setContent('<!doctype html><meta charset="utf-8"><style>body{margin:0;font:16px Segoe UI,sans-serif;background:#faf4f6}</style><body class="provider-body" data-provider-theme="pink-porcelain"></body>');
 await page.addStyleTag({path:'hot-windows.css'});
 await page.addScriptTag({path:'hot-windows.js'});
 await page.addScriptTag({path:path.join(out,'fixture.js')});
 const button=k=>page.locator('[data-hw="'+k+'"]');
 const press=async k=>button(k).click({timeout:1800});
 const open=async opts=>page.evaluate(opts=>api.open(opts),opts);
 const take=async name=>{
   const geo=await page.evaluate(()=>{
    const d=document.querySelector('dialog'),body=d.querySelector('.hw-body'),btn=d.querySelector('footer button'),r=d.getBoundingClientRect();
    return {x:d.scrollWidth-d.clientWidth,inner:body.scrollWidth-body.clientWidth,y:body.scrollHeight-body.clientHeight,top:r.top,bottom:r.bottom,cta:btn?.getBoundingClientRect().bottom,width:innerWidth,height:innerHeight};
   });
   results.push({name,...geo});
   if(geo.x>1||geo.inner>1||geo.top< -1||geo.bottom>geo.height+1||geo.cta>geo.height+1)errors.push(name+' bounds');
   await page.screenshot({path:path.join(out,name+'.png')});
 };
 const start={view:'create',time:'17:00'};
 for(const [w,h] of [[320,568],[360,640],[360,666],[390,760],[760,900],[1440,900]]){
   await page.setViewportSize({width:w,height:h});const tag=w+'-'+h;
   await open(start);await take(tag+'-create');
   assert((await page.locator('.hw-result').innerText()).includes('₽/ч'));
   const pos=()=>button('commit').evaluate(el=>el.getBoundingClientRect().y),y=await pos();
   for(const [pct,amount] of [[10,'2250'],[15,'2125'],[20,'2000']]){
     await press('price-'+pct);assert.equal(await page.locator('[data-hw-field=amount]').inputValue(),amount);
     assert(Math.abs(await pos()-y)<1,'button moved');
   }
   await press('custom');await page.locator('[data-hw-field=amount]').fill('500');
   assert(await button('commit').isDisabled());await take(tag+'-low');
   if(w===360&&h===666){
     await page.setViewportSize({width:360,height:300});await page.waitForTimeout(100);
     await take('keyboard');assert(await page.locator('.hw-result').evaluate(e=>e.getBoundingClientRect().bottom<=document.querySelector('footer').getBoundingClientRect().top));await page.setViewportSize({width:w,height:h});
     const big=await page.addStyleTag({content:'dialog.hw34 :is(label,button,input,select,.hw-result,.hw-service) {font-size:18px!important}'});
     await take('large');await big.evaluate(e=>e.remove());
     await page.evaluate(()=>fixture.base.services[0].cost=null);
     await open(start);await take('unknown-cost');
     assert(!(await page.locator('.hw-result').innerText()).includes('₽/ч'));
     await page.evaluate(()=>fixture.base.services[0].cost=60000);
     await open({view:'list'});await take('list');await press('settings');await take('settings');
     await page.locator('[data-hw-field=lead]').fill('0');await press('commit');
     assert.equal(await page.evaluate(()=>fixture.calls.length),0);assert((await page.locator('footer').innerText()).includes('15 минут'));
     await press('back');await press('stats');await take('stats');
     await open({offerId:'one'});await take('active');await press('share');await take('share');
     await open({view:'cancel',time:'17:00'});await take('cancel')
   }
   await page.evaluate(()=>fixture.base.services[0].name='Массаж спины и шейно-воротниковой зоны с дополнительным уходом за кожей');
   await open(start);await take(tag+'-long');
   if(h===568){const full=()=>page.locator('.hw-times').evaluate(d=>[...d.children].filter(c=>{const r=c.getBoundingClientRect(),b=d.getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1}).map(c=>c.textContent));
    assert.deepEqual(await full(),['16:00','17:00','18:00']);
    await page.locator('.hw-times').evaluate(d=>d.scrollTop=d.scrollHeight);
    await page.waitForTimeout(300);assert((await full()).includes('21:00'));}
   await page.evaluate(()=>fixture.base.services[0].name='Массаж спины');
 }
 await page.evaluate(()=>{Object.assign(fixture.base.offers[0],{lead:30,expiresAt:'2031-01-06T16:30:00+04:00'});fixture.now=Date.now;const t=performance.now();const initial=Date.parse(fixture.base.offers[0].expiresAt)-1500;Date.now=()=>initial+performance.now()-t});
 await open({offerId:'one'});await press('edit');await press('lead-15');
 assert(await button('commit').isEnabled());
 await page.locator('dialog[data-screen="active"]').waitFor({timeout:3500});
 assert.equal(await button('commit').count(),0);assert.equal(await button('edit').count(),0);
 await page.evaluate(()=>{Date.now=fixture.now});await take('expired-edit');
 await page.evaluate(()=>{fixture.write=async cmd=>{if(fixture.calls.length===1)throw Error('timeout');return {...fixture.base,savedId:'one'}};});
 await open(start);await press('commit');await press('retry');
 const calls=await page.evaluate(()=>fixture.calls);
 assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].price,200000);
 await page.evaluate(()=>fixture.base.capabilities.publish=false);await open(start);assert.equal(await button('commit').count(),0);
 await page.evaluate(()=>{fixture.read=()=>new Promise(r=>fixture.resolve=r);api.open({view:'list'});api.clear();fixture.resolve(fixture.base)});
 assert.equal(await page.locator('dialog[open]').count(),0);
 await page.evaluate(()=>api.destroy());await page.close();
 }finally{await browser.close();fs.writeFileSync(path.join(out,'layout.json'),JSON.stringify({results,errors},null,2));console.log(results.length,errors,results.filter(x=>x.y>1).map(x=>[x.name,x.y]))}
 assert.equal(errors.length,0);
})().catch(err=>{console.error(err.message,err.stack.split('\n')[1]);process.exitCode=1})

