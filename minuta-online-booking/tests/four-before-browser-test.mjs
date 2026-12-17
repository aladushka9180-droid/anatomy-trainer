import {mkdirSync,readFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const {launch,createFixture}=await import(pathToFileURL(root+'tests/commerce-recovery-fixture.mjs'));
const {startFixture}=await import(pathToFileURL(root+'tests/new-booking-card-fixture.mjs'));
const out=process.env.FOUR_UI_OUTPUT || 'four-ui-before';mkdirSync(out,{recursive:true});
const browser=await launch();let server;
try{
 const f=await createFixture(browser,{width:1440});
 await f.page.evaluate(()=>document.body.dataset.providerTheme='luxury');
 await f.page.screenshot({path:out+'/commerce-1440.png',fullPage:true});
 await f.page.addScriptTag({url:'https://sales.audit.test/minuta-online-booking/loyalty-program-v166.js'});
 await f.page.evaluate(async()=>{
  const $=s=>document.querySelector(s);$('#commercePanel').hidden=true;$('#loyaltyPanel').hidden=false;
  window.baselineLoyalty=MinutaLoyalty.createController({db:{async rpc(){return {data:{enabled:false,rule:null,clients:[],accounts:[],rewards:[],history:[],stats:{issued:0,redeemed:0}}};}},$,escapeHtml:v=>String(v),notify(){},requireWrites:()=>true,getCurrentUser:()=>({id:auditIds.owner}),getSessionGeneration:()=>1,sessionIsCurrent:()=>true,applyWriteAvailability(){}});
  baselineLoyalty.bind();await baselineLoyalty.setOrganization(auditOrganization);
 });
 await f.page.screenshot({path:out+'/loyalty-1440.png',fullPage:true});await f.context.close();
 const fixture=await startFixture();server=fixture.server;
 const page=await browser.newPage({viewport:{width:390,height:900}});await page.goto(fixture.url);await page.waitForFunction(()=>window.fixtureReady||window.fixtureError);
 const error=await page.evaluate(()=>window.fixtureError||null);if(error)throw Error(error);
 await page.screenshot({path:out+'/booking-390.png',fullPage:true});await page.close();console.log('BEFORE fixture screens rendered: commerce, loyalty, booking. Synthetic isolated data only. '+out);
}finally{await browser.close();if(server)await new Promise(r=>server.close(r));}