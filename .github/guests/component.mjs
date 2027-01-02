import fs from 'node:fs';import path from 'node:path';import assert from 'node:assert/strict';import {pathToFileURL,fileURLToPath} from 'node:url';import crypto from 'node:crypto';import cp from 'node:child_process';
const [repo,head,kind]=process.argv.slice(2),dir=path.dirname(fileURLToPath(import.meta.url)),short=head.slice(0,9),receipt=JSON.parse(fs.readFileSync(dir+'/publish-'+short+'/'+(kind==='public'?'PUBLIC':'PREPUBLIC')+'.json')),hash=b=>crypto.createHash('sha256').update(b).digest('hex');
cp.execFileSync(process.execPath,[dir+'/component.cjs',head,'demo'],{cwd:repo});
const load=n=>fs.readFileSync(dir+'/demo/'+n,'utf8'),manifest=JSON.parse(load('pins.json'));
for(const [n,h] of Object.entries(manifest.files))assert.equal(hash(load(n)),h);
for(const [n,h] of Object.entries(manifest.inputs))assert.equal(receipt.files[n]?.sha256,h,'unverified input '+n);
const report={head,digest:hash(load('pins.json')),rows:[],issues:[],closed:[]};
const qa=dir+'/phone-'+short+'-proof';fs.mkdirSync(qa);
const {chromium}=await import(pathToFileURL(process.env.MINUTA_PLAYWRIGHT_MODULE).href);
const browser=await chromium.launch({headless:true,args:['--disable-background-networking','--disable-sync','--disable-quic','--host-resolver-rules=MAP * ~NOTFOUND','--proxy-server=http://127.0.0.1:9']});
const original=head.startsWith('8d6414d1b');
try{
for(const [w,h] of [[360,666],[320,568],[390,844],[760,900],[1440,900]]){
const page=await browser.newPage({viewport:{width:w,height:h},isMobile:w<980,hasTouch:w<980,serviceWorkers:'block',locale:'ru-RU'});page.setDefaultTimeout(4000);
await page.context().route('**/*',r=>r.abort());await page.context().routeWebSocket('**/*',ws=>ws.close());
page.on('pageerror',err=>report.issues.push(err.message.slice(0,190)));
try{
for(const mode of ['team','select','roles','professions','services']){
const tag=w+'-'+mode,row={tag};report.rows.push(row);
try{
await page.goto('about:blank');
const html='<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \x27none\x27; img-src data:; font-src data:; style-src \x27unsafe-inline\x27; script-src \x27nonce-U2Nyb2xsVGVzdA==\x27; connect-src \x27none\x27; form-action \x27none\x27"><style>'+load('theme.css')+'</style></head><body class="provider-body"><script nonce="U2Nyb2xsVGVzdA==">window.proListCase="'+mode+'";window.proListTheme="'+(w===760?'sage':'pink-porcelain')+'";\n'+load('after.js')+'</script></body></html>';
await page.setContent(html);
row.fonts=await page.evaluate(async()=> {
  const fonts=await Promise.all(['Manrope Schedule','Eldion Studio'].map(name=>document.fonts.load('600 16px "'+name+'"','Абв123')));
  await document.fonts.ready;return fonts.map(list=>list.filter(f=>f.status==='loaded').length);
});
assert.deepEqual(row.fonts,[2,2]);await page.waitForTimeout(330);
const selector=({team:'.ts-mobile:visible,.ts-desktop:visible',roles:'.contextual-help__panel table',select:'#proSelectList',professions:'.service-profession-grid',services:'.service-presets-shell>main'})[mode];
const list=page.locator(selector).first();
const shot=async label=>{await page.screenshot({path:qa+'/'+tag+'-'+label+'.png'})};
if(!await list.isVisible()){row.missing=true;await shot('missing');report.issues.push(tag+' missing');continue}
await list.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));await page.waitForTimeout(160);
const view=async action=>list.evaluate((el,[mode,action])=>{
const rect=o=>{const b=o?.getBoundingClientRect();return b?[b.x,b.y,b.right,b.bottom]:[]};
const cols={team:el.matches('.ts-desktop')?'tbody tr>th':'.ts-mobile-person',roles:'tbody tr',select:'.pro-select-option',professions:'.service-profession-chip',services:'.service-preset-option'};
const items=el.querySelectorAll(cols[mode]),last=items[items.length-1],bb=last?.getBoundingClientRect(),at=bb&&document.elementFromPoint(bb.x+bb.width/2,bb.y+bb.height/2);
const style=getComputedStyle(el),b=el.getBoundingClientRect();
if(action==='scroll'){el.scrollTop=el.scrollHeight;if(el.scrollTop===0)last?.scrollIntoView({block:'end',behavior:'instant'})}
const header=el.querySelector('.ts-days,thead th');
return {width:innerWidth,height:innerHeight,x:document.documentElement.scrollWidth-innerWidth,outer:scrollY,items:items.length,extent:el.scrollHeight-el.clientHeight,scrolled:el.scrollTop,rail:document.documentElement.dataset.proRails,active:el.hasAttribute('data-pro-scrolling'),thumb:style.scrollbarColor,container:rect(el),head:rect(header),last:rect(last),visible:!!(last&&bb.y>=-1&&bb.bottom<=innerHeight+1&&last.contains(at)),point:[Math.max(1,b.x+18),Math.max(1,Math.min(innerHeight-4,b.y+b.height/2))]};
},[mode,action]);
row.start=await view('');
if(mode==='team'&&w===1440){
 const size=await list.evaluate(e=>[e.clientWidth,e.scrollWidth]);row.size=size;if(size[0]<660)report.issues.push(tag+' grid width');
}await shot('top');await view('scroll');await page.waitForTimeout(120);row.active=await view('');await shot('bottom');
if(['select','professions','services'].includes(mode)){await page.mouse.move(...row.active.point);await page.mouse.wheel(0,660)}
await page.waitForTimeout(850);row.end=await view('');
if(!original&&row.end.extent>2&&row.end.rail==='overlay'&&(!row.active.active||row.end.active||row.active.thumb===row.end.thumb))report.issues.push(tag+' indicator');
if(mode==='select'&&w===360&&!original){
  await page.emulateMedia({forcedColors:'active'});row.forced=await view('');if(row.forced.thumb!=='auto')report.issues.push(tag+' contrast');
  await page.emulateMedia({forcedColors:'none'});
}
if(mode==='team'&&!original&&(row.active.extent<=0||Math.abs(row.active.head[1]-row.start.head[1])>1))report.issues.push(tag+' team header');
if(!original&&(row.end.x>1||!row.end.visible||(['select','professions','services'].includes(mode)&&row.end.outer!==row.active.outer)))report.issues.push(tag+' bounds');
}catch(e){report.issues.push(tag+' '+String(e).slice(0,160))}
}
}finally{await page.close();assert(page.isClosed());report.closed.push(w)}
}
}finally{await browser.close();report.complete=!browser.isConnected()&&report.closed.length===5;fs.writeFileSync(qa+'/result.json',JSON.stringify(report));console.log('isolated phone',report.rows.length,report.complete,JSON.stringify(report.issues.slice(0,7)))}
assert(report.complete);assert.deepEqual(report.issues,[]);
