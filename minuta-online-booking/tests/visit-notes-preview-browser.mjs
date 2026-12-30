import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {startFixture} from './client-profile-card-fixture.mjs';
const {chromium}=await import(process.env.MINUTA_PLAYWRIGHT_MODULE?pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href:'playwright');
const {server,url}=await startFixture();
const browser=await chromium.launch({headless:true});
try {
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url().startsWith(url)?route.continue():route.abort());
  await page.goto(url);
  await page.waitForFunction(()=>window.fixtureReady);
  await page.addScriptTag({url:url+'client-records.js'});
  await page.evaluate(()=>{
    profileOptions.scope='actor:office';
    renderProfile();
    const row={id:'entry',kind:'note',booking_id:'done',body:'<b>Только текст</b> '+'я'.repeat(400),created_at:'2026-11-01T09:00Z'};
    const entries=[row,{...row,id:'other',booking_id:null,body:'Общая заметка'},
      {...row,id:'old',body:'Устаревшая',created_at:'2026-10-01T09:00Z'}];
    const db={rpc:async()=>({data:{enabled:true,entries}})};
    window.records=MinutaClientRecords.createController({db,getContext:()=>({userId:'actor',sessionGeneration:1}),requireWrites:()=>false});
    records.bind();
    records.setOrganization({id:'office',current_role:'owner'});
    records.setClient({phone:fixtureClient.phone,bookings:[{id:'done',at:'2026-08-19T15:00:00Z',title:'Визит'}]});
  });
  assert.deepEqual(errors,[]);
  const note=page.locator('.profile-visit-note');
  assert.equal(await note.count(),1);
  assert.equal(await note.locator('b').count(),0);
  assert.match(await note.locator('summary').innerText(),/^<b>Только текст/);
  for (const width of [319,360,390,760,1440]){
    await page.setViewportSize({width,height:850});
    await note.locator('summary').click({timeout:3000});
    assert.equal(await note.locator('p').isVisible(),true);
    assert.ok(await note.evaluate(el=>el.getBoundingClientRect().right<=innerWidth+1));
    await note.locator('summary').click();
  }
  assert.deepEqual(await page.evaluate(()=>fixtureClicks),[]);
  await page.evaluate(()=>{profileOptions.scope='other:office';renderProfile()});
  assert.equal(await note.count(),0);
  await page.evaluate(()=>{profileOptions.scope='actor:office';renderProfile();records.reset()});
  assert.equal(await note.count(),0);
  assert.deepEqual(errors,[]);
  console.log('Visit notes: preview, latest linked only, escaping, 5 widths, scope and reset PASS');
} finally {await browser.close();server.close();}
