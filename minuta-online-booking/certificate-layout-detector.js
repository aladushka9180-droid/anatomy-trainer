(function (scope) {
  'use strict';
  const scriptURL = typeof document !== 'undefined' ? document.currentScript?.src : null;
  const assets = scriptURL ? new URL('vendor/certificate-ocr/', scriptURL).href : null;
  let runtime;
  function loadRuntime() {
    if (scope.Tesseract) return Promise.resolve(scope.Tesseract);
    if (!runtime) runtime = new Promise((resolve, reject) => {
      if (!assets || location.protocol === 'file:') { reject(new Error('recognition_unavailable')); return; }
      const script = document.createElement('script'); script.src = assets + 'tesseract.min.js';
      script.onload = () => scope.Tesseract ? resolve(scope.Tesseract) : reject(new Error('recognition_unavailable'));
      script.onerror = () => { script.remove(); reject(new Error('recognition_unavailable')); };
      document.head.append(script);
    }).catch(reason => { runtime = null; throw reason; });
    return runtime;
  }
  function horizontalLines(data, width, height) {
    const ink = (x,y) => {
      const i = (y * width + x) * 4;
      return data[i+3] > 180 && data[i]*.299 + data[i+1]*.587 + data[i+2]*.114 < 185;
    };
    const rows = [], minimum = Math.max(30, Math.round(width * .12));
    for (let y=0; y<height; y++) {
      let start=-1, last=-1;
      for (let x=0; x<=width+2; x++) {
        if (x<width && ink(x,y)) { if(start<0)start=x;last=x; }
        else if(start>=0 && x-last>2) {
          if(last-start>=minimum && start>width*.025 && last<width*.975)rows.push({x0:start,x1:last,y0:y,y1:y});
          start=-1;
        }
      }
    }
    const groups=[];
    for(const row of rows){
      const previous=groups.findLast(line=>row.y0-line.y1<=2&&Math.abs(line.x0-row.x0)<4&&Math.abs(line.x1-row.x1)<4);
      if(previous)previous.y1=row.y1;else groups.push({...row});
    }
    return groups.filter(line=>line.y1-line.y0<=Math.max(4,height*.007));
  }
  // Some printers use a dotted rule. Only consider regular runs close to a label.
  function dottedRule(data,width,height,box) {
    const start=Math.max(0,Math.floor(box.x1)), stop=Math.min(width,Math.ceil(start+width*.055));
    const radius=Math.max(3,Math.round(height*.012));
    const ink=(x,y)=>{
      const i=(y*width+x)*4;
      return data[i+3]>180 && data[i]+data[i+1]+data[i+2]<540;
    };
    let best;
    for(let y=Math.max(0,Math.floor(box.y1-radius));y<Math.min(height,box.y1+radius);y++){
      let first=-1,last=-1,dots=0,period=0;
      for(let x=start;x<width;x++){
        if(first<0 ? x>stop : x-last>Math.max(10,width*.012))break;
        if(!ink(x,y)||(x>0&&ink(x-1,y)))continue;
        if(first<0)first=x;
        else if(!period)period=x-last;
        else if(Math.abs(x-last-period)>Math.max(1,period*.3))break;
        last=x;dots++;
      }
      if(dots>=10 && last-first>width*.12 && (!best||last-first>best.x1-best.x0))
        best={x0:first,x1:last,y0:y,y1:y};
    }
    return best;
  }
  function labelKind(value) {
    const text = String(value).toLocaleLowerCase('ru-RU').replace(/ё/g,'е').replace(/\s+/g,' ').trim();
    if (/^дата[:.]?$/.test(text)) return 'date';
    if (/дата\s*(выдач|выпуск)|выдан|issue[d]?\s*date|date\s*issued/.test(text)) return 'date';
    if (/номер|certificate\s*(no|number)|^(№|n[oº°]?\.?|n[23])$/.test(text)) return 'number';
    if (/процедур|услуг|вид\s*массаж|название\s*массаж|подарен|treatment|service/.test(text)) return 'procedure';
    return null;
  }
  function suggest(data, width, height, labels, lines=horizontalLines(data,width,height)) {
    const proposals={};
    for(const key of ['procedure','date','number']){
      const anchors=labels.filter(label=>labelKind(label.text)===key && label.confidence>=35);
      const candidates=[];
      for(const anchor of anchors){
        const box=anchor.bbox;
        if(key==='date' && /^дата[:.]?$/i.test(anchor.text.trim()) &&
            labels.some(l=>/дата\s+(оконч|покуп|запис|действ|визита|рожд)/i.test(l.text)&&l.bbox.y0<=box.y1&&l.bbox.y1>=box.y0))continue;
        const dotted=dottedRule(data,width,height,box);
        for(const line of dotted?[...lines,dotted]:lines){
        const center=(anchor.bbox.x0+anchor.bbox.x1)/2, delta=(line.y0-(anchor.bbox.y0+anchor.bbox.y1)/2)/height;
        const gap=(line.x0-box.x1)/width;
        const beside=gap>=-.007 && gap<.065 && Math.abs(line.y0-box.y1)<height*.024;
        if(!beside && (Math.abs(delta)>.12 || center<line.x0-width*.02 || center>line.x1+width*.02))continue;
        // A money amount can be directly under a printed serial number.
        if(key==='number' && labels.some(l=>/сумм|номинал|amount/i.test(l.text) &&
            l.bbox.y1<=line.y0 && line.y0-l.bbox.y1<height*.1 &&
            l.bbox.x1>=line.x0 && l.bbox.x0<=line.x1))continue;
        const distance=beside ? Math.abs(line.y0-box.y1)/height+Math.abs(gap)*.15 :
          Math.abs(delta)+Math.abs(center-(line.x0+line.x1)/2)/width*.25;
        candidates.push({line,distance});
        }
      }
      candidates.sort((a,b)=>a.distance-b.distance);
      if(!candidates.length)continue;
      // Two equally plausible places remain a manual choice.
      if(candidates.some(c=>c.line!==candidates[0].line && c.distance-candidates[0].distance<.01 &&
        (Math.abs(c.line.y0-candidates[0].line.y0)>3 || Math.abs(c.line.x0-candidates[0].line.x0)>4)))continue;
      const line=candidates[0].line, size=key==='procedure'?.0315:.023;
      const field={x:(line.x0+line.x1)/2/width,y:(line.y0-Math.max(3,height*.002))/height,width:(line.x1-line.x0)/width*.94,size,italic:key==='procedure'};
      const top=Math.max(0,Math.floor(field.y*height-size*height*1.25));
      let dark=0,total=0;
      // Filled-in certificates and busy backgrounds must not be treated as blank templates.
      for(let y=top;y<Math.floor(field.y*height)-2;y+=2)for(let x=Math.round(line.x0+5);x<line.x1-5;x+=2){
        const i=(y*width+x)*4;total++;if(data[i+3]>180 && (data[i]+data[i+1]+data[i+2])/3<145)dark++;
      }
      if(total && dark/total<.025 && field.x>.03 && field.x<.97 && field.y>.03 && field.y<.97)proposals[key]=field;
    }
    // A line may never serve two different fields.
    const keys=Object.keys(proposals);
    for(let i=0;i<keys.length;i++)for(let j=i+1;j<keys.length;j++){
      const a=proposals[keys[i]],b=proposals[keys[j]];
      if(a&&b&&Math.abs(a.y-b.y)<.01 && Math.abs(a.x-b.x)<.03){delete proposals[keys[i]];delete proposals[keys[j]];}
    }
    return proposals;
  }
  // Keep recognized fields distinct from editable guesses. Use an integral map
  // to score whole text rectangles, including decoration the OCR cannot read.
  function arrange(data,w,h,labels,lines=horizontalLines(data,w,h),known=suggest(data,w,h,labels,lines)) {
    const stride=w+1, ink=new Uint32Array(stride*(h+1)), rules=[];
    for(let y=0;y<h;y++){
      let count=0,start=-1;
      for(let x=0;x<w;x++){
        const i=(y*w+x)*4, tone=Math.min(data[i],data[i+1],data[i+2]);
        const dark=data[i+3]>150 && tone<218;
        if(dark){
          // Dark ink, saturated decoration and fine stripes cost more than a flat tint.
          const edge=y>0 && Math.abs(data[i+1]-data[i+1-4*w])>25;
          count+=tone<155 || edge || Math.max(data[i],data[i+1],data[i+2])-tone>108 ? 1000 : 1;
        }
        ink[(y+1)*stride+x+1]=ink[y*stride+x+1]+count;
        if(dark && start<0)start=x;
        if(!dark && start>=0){
          if(x-start>w*.34 && y>h*.32 && y<h*.96 && start>w*.025 && x<w*.975)
            rules.push({left:start/w,right:x/w,y:y/h});
          start=-1;
        }
      }
    }
    function density(left,top,right,bottom) {
      const a=Math.max(0,Math.floor(left*w)), b=Math.min(w,Math.ceil(right*w));
      const c=Math.max(0,Math.floor(top*h)), d=Math.min(h,Math.ceil(bottom*h));
      return (ink[d*stride+b]-ink[d*stride+a]-ink[c*stride+b]+ink[c*stride+a])/(1000*(b-a)*(d-c));
    }
    const layout={}, keys=['procedure','date','number'];
    const clear=p=>Object.values(layout).every(q=>Math.abs(q.y-p.y)>Math.max(q.size,p.size)*1.32 ||
      Math.abs(q.x-p.x)>(q.width+p.width)/2+.012);
    for(const key of keys)if(known[key] && clear(known[key]))layout[key]=known[key];
    if(!layout.number){
      // A short printed serial slot, e.g. "№ ___ / ___", can be too
      // narrow for the long-rule detector. Stop before the slash or amount.
      for(const {text,bbox:b,confidence} of labels){
        if(confidence<50 || !/^№$/.test(text))continue;
        const left=b.x1/w, y=b.y1/h;
        if(left>.91 || y<.05 || y>.96)continue;
        let right=left+.004;
        while(right<Math.min(.972,left+.15) && !density(right,y-.021,right+.002,y-.002))right+=.002;
        if(right-left<.036)continue;
        const p={x:(left+right)/2,y:y-.002,width:Math.max(.05,right-left-.004),size:.022,italic:false};
        if(clear(p)){layout.number=p;break;}
      }
    }
    if(!layout.procedure){
      let best,rank=Infinity;
      for(const {left,right,y} of rules){
        if(y>.84 || labels.some(l=>/кому|получател|дарят|на имя|сумм|номинал|телефон|адрес|дата|выдан|срок|действител|количество|amount|recipient/i.test(l.text)
          && (l.bbox.y1-l.bbox.y0)<h*.11 && Math.abs(l.bbox.y1/h-y)<.038 && l.bbox.x0/w<right))continue;
        // Underlined captions often occupy the beginning of the rule.
        let x0=left;
        while(x0<right-.29 && density(x0,y-.052,right-.006,y-.008)>.0007)x0+=.006;
        const width=right-x0-.018, x=(right+x0)/2;
        if(width<.285 || density(x0,y-.052,right-.006,y-.008)>.0007)continue;
        const p={x,y:y-.009,width,size:.0315,italic:true};
        const score=Math.abs(y-.61)+Math.abs(x-.5)*.11;
        if(score<rank && clear(p)){best=p;rank=score;}
      }
      if(best)layout.procedure=best;
    }
    // Keep unrelated printed lines, including recipient and phone, clear.
    const reserved=Array.from({length:101},()=>[]);
    for(const line of lines){
      if(line.x1-line.x0<w*.25)continue;
      const row=Math.round(line.y0/h*100);
      for(let j=Math.max(0,row-6);j<=Math.min(100,row+2);j++)
        reserved[j].push([line.x0/w,line.x1/w]);
    }
    for(const key of keys){
      if(layout[key])continue;
      const main=key==='procedure', date=key==='date', size=main ? .0315 : .024;
      const targetX=main ? .5 : date ? .27 : .76, targetY=main ? Math.min(.61,(layout.number?.y||1)-.045) : layout.date?.y||.91;
      let best,rank=Infinity;
      const widths=main?[.66,.49,.35]:date?[.23,.17,.13]:[.17,.12,.09];
      for(const width of widths)for(let row=95;row>=8;row--)for(let col=5;col<=95;col++){
        const x=col/100,y=row/100, left=x-width/2, right=x+width/2;
        if(left<.035 || right>.965)continue;
        const p={x,y,width,size,italic:main};
        if(!clear(p))continue;
        const cost=(reserved[row].some(([a,b])=>left<b&&right>a) ? 3 : 0)+density(left,y-size*1.06,right,y+size*.12)*45+
          density(left-.01,y-size*1.25,right+.01,y+size*.4)*.45+
          Math.abs(x-targetX)*.24+Math.abs(y-targetY)*(main?1:4)+(widths[0]-width)*.34;
        if(cost<rank){best=p;rank=cost;}
      }
      layout[key]=best;
    }
    return layout;
  }
  function tsvLabels(tsv) {
    const rows=String(tsv||'').trim().split('\n').slice(1).map(row=>row.split('\t')), groups=new Map();
    for(const row of rows){
      if(row[0]!=='5'||!row[11]?.trim())continue;
      const [x,y,w,h]=row.slice(6,10).map(Number),confidence=Number(row[10]);if(![x,y,w,h,confidence].every(Number.isFinite))continue;
      const word={text:row[11],confidence,bbox:{x0:x,y0:y,x1:x+w,y1:y+h}};
      const key=row.slice(1,5).join('-');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(word);
    }
    const labels=[];
    for(const words of groups.values()){
      labels.push(...words);
      if(words.length>1)labels.push({text:words.map(w=>w.text).join(' '),confidence:words.reduce((n,w)=>n+w.confidence,0)/words.length,
        bbox:{x0:Math.min(...words.map(w=>w.bbox.x0)),y0:Math.min(...words.map(w=>w.bbox.y0)),x1:Math.max(...words.map(w=>w.bbox.x1)),y1:Math.max(...words.map(w=>w.bbox.y1))}});
    }
    return labels;
  }
  function createJob(image, onProgress=()=>{}, {auto=false}={}) {
    let stopped=false,worker=null,rejectStop,resolveStop,fallback;
    const stop=new Promise((resolve,reject)=>{resolveStop=resolve;rejectStop=reject;});
    function cancel(){if(stopped)return;stopped=true;rejectStop(new Error('recognition_cancelled'));worker?.terminate().catch(()=>{});}
    const task=(async()=>{
      const canvas=document.createElement('canvas'), scale=Math.min(1,1800/Math.max(image.width,image.height));
      canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);
      const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
      const analyze=labels=>{
        const lines=horizontalLines(pixels,canvas.width,canvas.height);
        const found=suggest(pixels,canvas.width,canvas.height,labels,lines);
        return auto ? {found,layout:arrange(pixels,canvas.width,canvas.height,labels,lines,found)} : found;
      };
      if(auto)fallback=()=>analyze([]);
      let labels;
      try{
        const T=await loadRuntime();if(stopped)throw new Error('recognition_cancelled');
        worker=await T.createWorker(['rus','eng'],1,{workerPath:assets+'worker.min.js',corePath:assets,langPath:assets.slice(0,-1),workerBlobURL:false,cacheMethod:'none',
          logger:()=>{if(!stopped)onProgress()},errorHandler:()=>{}});
        if(stopped){await worker.terminate();throw new Error('recognition_cancelled');}
        try{
          await worker.setParameters({tessedit_pageseg_mode:T.PSM.SPARSE_TEXT,user_defined_dpi:'200'});
          const {data}=await worker.recognize(canvas,{}, {text:false,tsv:true});
          if(stopped)throw new Error('recognition_cancelled');
          labels=tsvLabels(data.tsv);
        }finally{await worker.terminate();worker=null;}
      }catch(error){
        if(!auto||stopped)throw error;
        labels=[];
      }
      return analyze(labels);
    })();
    const timer=setTimeout(()=>{
      if(!fallback || stopped){cancel();return;}
      // An OCR timeout still leaves enough image data for a geometric proposal.
      try{resolveStop(fallback());}catch(error){rejectStop(error);}
      cancel();
    },60000);
    return {cancel,promise:Promise.race([task,stop]).finally(()=>clearTimeout(timer))};
  }
  const api={createJob,arrange,suggest,horizontalLines,labelKind,tsvLabels};scope.MinutaCertificateLayoutDetector=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
