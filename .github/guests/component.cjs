const fs=require('node:fs'),path=require('node:path'),A=require('node:assert/strict'),ch=require('node:crypto'),cp=require('node:child_process');
const [base,name]=process.argv.slice(2),src=process.cwd(),target=path.join(__dirname,name);
A(/^[0-9a-f]{40}$/.test(base)&&/^[a-z0-9-]+$/.test(name));fs.mkdirSync(target);
const sum=s=>ch.createHash("sha256").update(s).digest('hex'),inputs={},files={};
function read(n,opaque=false){A(/^[\w.-]+$/.test(n)&&!n.includes('..'));const b=cp.execFileSync('git',['show',base+':minuta-online-booking/'+n],{cwd:src,maxBuffer:16000000});inputs[n]=sum(b);return opaque?b:b.toString('utf8')}
function emit(n,txt){fs.writeFileSync(path.join(target,n),txt);files[n]=sum(txt)}
const page=read('provider.html');
const links=Array.from(page.replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi,'').matchAll(/<link[^>]*\bhref="([\w.-]+\.css)(?:\?[^"]*)?"/g),x=>x[1]);
if(!links.includes('team-schedule-ui.css'))links.push('team-schedule-ui.css');
const css=links.map(f=>read(f)).join('\n').replace(/url\(([^)]*)\)/gi,(all,x)=>{
 const file=x.replace(/["']/g,'').trim();
 if(/^manrope-(latin|cyrillic)-v20\.woff2$/.test(file)){
   const font=read(file,true);A.equal(font.subarray(0,4).toString(),'wOF2');
   return 'url("data:font/woff2;base64,'+font.toString('base64')+'")'
 }
 return /^data:/i.test(file)?all:'url("data:,")'
});
A(!/@import\s/.test(css));A(links.includes('service-presets.css')&&links.includes('provider-selects.css'));emit('theme.css',css);
const start=page.indexOf('<section class="panel organization-section organization-shifts"'),end=page.indexOf('<section class="panel organization-section organization-payroll"');
A(start>0&&end>start);const fragment=page.slice(start,end).trim().replace(/href="ui-icons.svg#/g,'href="#').replace(/id="(shiftsPanel|shiftWorkspace)" hidden/g,'id="$1"');
const role=page.match(/<div data-contextual-help [^>]+data-help-role-table="1"[^>]*><\/div>/)[0];
const lib=['provider-selects.js','service-presets-catalog.js','service-presets.js','contextual-help.js','team-schedule-ui.js',...(page.includes('provider-list-scroll.js?')?['provider-list-scroll.js']:[])].map(read).join('\n;\n');
const code='(()=>{const b=document.body;b.className="provider-body";document.documentElement.className="provider-ready top-level";b.dataset.providerTheme=globalThis.proListTheme||"pink-porcelain";b.dataset.providerLayout="soft";const mode=globalThis.proListCase||"professions";const root=document.createElement("section");root.className="provider-app";root.id="dashboard";b.append(root);if(mode!=="professions"&&mode!=="services")root.innerHTML='+JSON.stringify('<aside class="provider-sidebar" aria-hidden="true"></aside><div class="provider-workspace"><section class="provider-view" data-provider-panel="organization"><div class="organization-workspace" id="organizationWorkspace">'+fragment+role+'</div></section></div>')+';})();';
function boot(){
 const $=id=>document.getElementById(id);
 const mode=globalThis.proListCase||'professions';
 document.addEventListener('submit',e=>e.preventDefault(),true);
 document.addEventListener('click',e=>{if(e.target.closest('a, [data-shift-pdf],[data-section-target],[data-start-custom-service]')){e.preventDefault();e.stopImmediatePropagation()}},true);
 if(mode==='professions'||mode==='services'){
   const ids=MinutaServicePresetCatalog.professions.slice(0,8).map(x=>x.id);
   MinutaServicePresets.open({professionIds:mode==='services'?ids:[]});
   if(mode==='services'){document.querySelector('[data-service-presets-next]').click();document.activeElement?.blur()}
 }else{
   $('shiftStartDate').value='2031-05-01';
   $('shiftCreator').hidden=$('absenceCreator').hidden=true;
   const performers=Array.from({length:34},(_,i)=>({id:'demo-'+i,display_name:'Специалист '+String(i+1).padStart(2,'0')}));
   MinutaTeamSchedule.render({performers,locations:[{id:'one',active:true,name:'Тестовый зал'}],utilization:[],absences:[],shifts:performers.map((p,i)=>({id:'shift-'+i,active:true,performer_id:p.id,shift_date:'2031-05-01',location_id:'one',start_time:'09:00',end_time:'17:00'}))});
   if(mode==='select'){$('teamScheduleFilters').open=true;requestAnimationFrame(()=>{$('teamSchedulePerson').parentNode.querySelector('.pro-select-trigger')?.click()})}
   if(mode==='roles'){MinutaContextualHelp.init();$('shiftsPanel').hidden=true;document.querySelector('.contextual-help__trigger').click()}
 }
 document.documentElement.dataset.loaded=mode;
}
const tail='if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot,{once:true});else boot()';
const full=code+'\n'+lib+'\n;('+function(){}.toString()+')();\n'+boot.toString()+'\n'+tail;
A(!/<\/script\b/i.test(full));emit('after.js',full);emit('after.css','/* styles in theme.css */');
emit('pins.json',JSON.stringify({head:base,files,inputs,body:'provider-body',css:links,setup:'Set proListCase to professions, services, select, team or roles before JS. Use inert empty body, no storage, no network or other code.'},null,2));
console.log(name,files,links.length)
