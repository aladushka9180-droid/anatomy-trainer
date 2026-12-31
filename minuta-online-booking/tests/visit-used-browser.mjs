import {startFixture} from './client-profile-card-fixture.mjs';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PW?pathToFileURL(process.env.PW).href:'playwright');
const {server,url}=await startFixture();
const browser=await chromium.launch({executablePath:process.env.BROWSER || undefined,args:['--no-sandbox']});
try{
 const p=await browser.newPage();p.setDefaultTimeout(5000);const errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 await p.goto(url);await p.waitForFunction(()=>window.fixtureReady);
 await p.evaluate(()=>{
   window.currentUser={id:'actor'};window.activeClientOrganizationId='office';
   window.db={rpc:async(method,params)=>method==='history_materials_v236'&&params.p_ids.join()==='done'?{data:{done:[{name:'Масло для массажа',quantity:4.5,unit:'мл'},{name:'Крем',quantity:2,unit:'г'},{name:'<test>',quantity:1,unit:'шт'}]}}:{}};
   profileOptions.scope='actor:office';renderProfile();
 });
 const used=p.locator('.profile-visit-used');
 await used.waitFor();assert.equal(await used.count(),1);
 assert.match(await used.innerText(),/Масло для массажа · 4,5 мл/);
 for(const width of [319,360,390,1280]){
  await p.setViewportSize({width,height:800});await used.locator('summary').click();
  assert.match(await used.innerText(),/<test>/);assert.equal(await used.locator('test').count(),0);
  assert.ok(await used.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1));
  if(width===390)console.log('VISUAL390:'+(await p.screenshot({type:'jpeg',quality:68})).toString('base64'));
  await used.locator('summary').click();
 }
 await p.evaluate(()=>{profileOptions.scope='other:org';renderProfile()});
 assert.equal(await used.count(),0);assert.deepEqual(errors,[]);
 console.log('Materials preview, scope and widths passed');
}finally{await browser.close();server.close()}
