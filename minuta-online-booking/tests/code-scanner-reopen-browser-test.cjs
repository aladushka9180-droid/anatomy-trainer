// Isolated dialog/canvas regression; no physical camera or external requests.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8').replaceAll('\r\n','\n');
const hash=x=>require('node:crypto').createHash('sha256').update(x).digest('hex');
const html=read('provider.html'),current=read('code-scanner.js');
const output=process.env.MINUTA_SCANNER_REOPEN_OUTPUT||path.join(root,'qa-output','scanner-reopen');
fs.mkdirSync(output,{recursive:true});
const extract=/<dialog\b[^>]*id="codeScannerDialog"[^>]*>[^]*?<\/dialog>/.exec(html)[0];assert.ok(extract.includes('data-close-code-scanner'));
const report={source:hash(current),errors:[],external:[],tests:[]};
async function fast(b,variant,source){
 const p=await b.newPage({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});p.setDefaultTimeout(4800);
 p.on('pageerror',e=>report.errors.push(e.message.slice(0,200)));
 await p.route('**/*',r=>{let u=new URL(r.request().url());if(u.origin!=='https://fixture.invalid'){report.external.push(u.origin);return r.abort()}return r.fulfill({body:u.pathname==='/'?'<!DOCTYPE html><html lang="ru"><body>'+extract+'</body></html>':'',contentType:'text/html'})});
 await p.goto('https://fixture.invalid/');await p.addStyleTag({content:read('code-scanner.css')});
 await p.evaluate(markup=>{
 const raw=new DOMParser().parseFromString(markup,'text/html');
 for(const id of ['inventoryMovementItem','inventoryItemSku'])for(const sel of ['#'+id,'[data-code-scan-target="'+id+'"]'])document.body.appendChild(document.importNode(raw.querySelector(sel),true));
 const el=id=>document.getElementById(id),d=el('codeScannerDialog'),v=el('codeScannerVideo');
 const canvas=document.createElement('canvas');canvas.width=160;canvas.height=120;const c=canvas.getContext('2d');const paint=()=>{c.fillStyle='#eee';c.fillRect(0,0,160,120);c.fillStyle='#333';for(let i=8;i<150;i+=6)c.fillRect(i,20,2,80)};paint();setInterval(paint,55);
 const streams=[],events=[],pending=[],closed=[];
 function snap(){return {open:d.open,live:streams.map(s=>s.getVideoTracks()[0].readyState),detects:pending.length,events:events.slice(),sku:el('inventoryItemSku').value,status:el('codeScannerStatus').textContent,video:!!v.srcObject}}
 Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{const s=canvas.captureStream(15);streams.push(s);return s}},configurable:true});
 window.BarcodeDetector=class {static async getSupportedFormats(){return ['ean_13','code_128']}detect(){return new Promise(resolve=>pending.push(resolve))}};
 document.addEventListener('minuta:code-scanned',e=>events.push(e.detail));
 d.addEventListener('close',e=>closed.push({...snap(),trusted:e.isTrusted}));
 const open=id=>document.querySelector('[data-code-scan-target="'+id+'"]').click();
 window.fixture={snap,closed,open,pending,go(){d.querySelector('[data-close-code-scanner]').click();open('inventoryItemSku');return {s:snap(),delivered:closed.length}}};
 },html.replace(/<script\b[^>]*>[^]*?<\/script>/gi,'').replace(/<link\b[^>]*>|<img\b[^>]*>/gi,''));
 await p.addScriptTag({content:source});await p.evaluate(()=>fixture.open('inventoryMovementItem'));await p.waitForFunction(()=>fixture.pending.length===1);
 const first=await p.evaluate(()=>fixture.snap());const immediate=await p.evaluate(()=>fixture.go());assert.equal(immediate.delivered,0);assert.ok(immediate.s.open);
 await p.waitForFunction(()=>fixture.closed.length>=1);
 await p.evaluate(()=>fixture.pending[0]([{rawValue:'STALE14'}]));await p.waitForFunction(()=>fixture.pending.length===2||fixture.snap().live[1]==='ended');
 await p.waitForTimeout(120);
 const {state,close}=await p.evaluate(()=>({state:fixture.snap(),close:fixture.closed[0]}));
 const result={variant,first,immediate,close,state};report.tests.push(result);assert.equal(close.trusted,true);assert.ok(close.open);assert.ok(state.open);assert.equal(state.sku,'');assert.equal(state.events.length,0);
 await p.locator('#codeScannerDialog').screenshot({path:path.join(output,'fast-'+variant+'.png'),animations:'disabled'});
 if(variant==='r1'){assert.deepEqual(state.live,['ended','ended']);assert.equal(state.detects,1);assert.equal(state.video,false)}
 else {assert.deepEqual(state.live,['ended','live']);assert.equal(state.detects,2);assert.equal(state.video,true);
 await p.evaluate(()=>fixture.pending[1]([{rawValue:'FRESH14'}]));await p.waitForFunction(()=>!fixture.snap().open);result.final=await p.evaluate(()=>fixture.snap());
 assert.deepEqual(result.final.live,['ended','ended']);assert.equal(result.final.sku,'FRESH14');assert.deepEqual(result.final.events,[{code:'FRESH14',targetId:'inventoryItemSku',mode:'inventory'}]);}
 console.log('PASS',variant,state.live,state.detects);await p.close();
}
(async()=>{let browser;try{
 browser=await chromium.launch({headless:true,...(process.env.MINUTA_BROWSER_CHANNEL?{channel:process.env.MINUTA_BROWSER_CHANNEL}:{})});
 report.browser=browser.version();await fast(browser,'current',current);
 assert.deepEqual(report.external,[]);assert.deepEqual(report.errors,[]);report.ok=true;
}finally{await browser?.close()}})().catch(error=>{
 report.errors.push(error.stack.slice(0,530));console.error(error.message.slice(0,290));process.exitCode=1;
}).finally(()=>fs.writeFileSync(path.join(output,'proof.json'),JSON.stringify(report,null,2)));
