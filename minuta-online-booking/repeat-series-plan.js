/* Lazy, form-local series planner. Creation remains in the provider write boundary. */
(function () {
  'use strict';
  let active;
  const esc = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const label = date => new Date(`${date}T12:00:00`).toLocaleDateString('ru-RU', {day:'numeric',month:'long',year:'numeric'});
  const visits = n => `${n} ${n % 10 === 1 && n !== 11 ? 'визит' : [2,3,4].includes(n % 10) && ![12,13,14].includes(n) ? 'визита' : 'визитов'}`;
  const minutes = time => Number(time.slice(0,2))*60 + Number(time.slice(3,5));
  const end = (time,duration) => { const m=minutes(time)+duration; return `${String(Math.floor(m/60)%24).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`; };
  function compactRange(first,last){
    const stamp=d=>d.split('-').reverse().join('.');
    if(first.slice(0,7)!==last.slice(0,7))return stamp(first)+'–'+stamp(last);
    const end=new Date(last+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'long'});
    return (first===last?'':Number(first.slice(-2))+'–')+end+' '+last.slice(0,4);
  }
  function buildPlan(context, overrides = {}) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(context.date) || !/^\d\d:\d\d$/.test(context.time)) return [];
    return Array.from({length:Math.min(24,Math.max(1,context.count))}, (_,index) => {
      const date=new Date(`${context.date}T12:00:00`); date.setDate(date.getDate()+index*context.interval*7);
      const iso=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
      return {date:overrides[index]?.date || iso,time:overrides[index]?.time || context.time,changed:Boolean(overrides[index])};
    });
  }
  function intersects(a,b,duration,buffer=0) {
    return a.date===b.date && minutes(a.time)<minutes(b.time)+duration+buffer && minutes(b.time)<minutes(a.time)+duration+buffer;
  }
  class SeriesPlan {
    constructor(options) {
      this.options=options; this.form=options.form; this.abort=new AbortController();
      this.overrides={}; this.statuses=[]; this.key=''; this.revision=0; this.editRevision=0; this.checking=false; this.view='list';
      this.init(); this.sync();
    }
    $(selector) { return this.form.querySelector(selector); }
    on(node,event,fn) { node.addEventListener(event,fn,{signal:this.abort.signal}); }
    context() { return {...this.options.getContext()}; }
    plan() { return buildPlan(this.context(),this.overrides); }
    payload() { return this.plan().map(({date,time})=>({date,time})); }
    serialize() { return {overrides:{...this.overrides}}; }
    restore(value) { this.overrides={...(value?.overrides||{})}; this.key=''; this.sync(); }
    destroy() { ++this.revision; ++this.editRevision; this.abort.abort(); this.overlay?.close(); for(const node of this.ownedNodes||[])node.remove(); }
    init() {
      const count=this.$('#newBookingOccurrences'), interval=this.$('#newBookingInterval');
      for(const [select,max] of [[count,24],[interval,12]]) {
        const value=select.value||'1';
        select.innerHTML=Array.from({length:max},(_,i)=>`<option value="${i+1}">${i+1}</option>`).join('');select.value=value;
      }
      for (const select of [count,interval]) { select.hidden=true; select.tabIndex=-1; select.setAttribute('aria-hidden','true'); }
      const existingNodes=new Set([this.form,...this.form.querySelectorAll('*')]);
      count.insertAdjacentHTML('afterend','<div class="series-stepper"><button type="button" data-series-step="-1" aria-label="Уменьшить количество визитов">−</button><span>Всего <input id="seriesCountInput" type="number" inputmode="numeric" min="1" max="24" aria-label="Количество визитов"><span id="seriesCountUnit">визитов</span></span><button type="button" data-series-step="1" aria-label="Увеличить количество визитов">+</button></div><small id="seriesCountCaption">Нажмите на число, чтобы ввести своё</small>');
      interval.insertAdjacentHTML('afterend','<div class="series-interval-choices" role="group" aria-label="Интервал между визитами"><button type="button" data-series-interval="1">Каждую неделю</button><button type="button" data-series-interval="2">Каждые 2 недели</button></div><button type="button" id="seriesOtherInterval" class="series-text-button">Другой интервал</button><label id="seriesOtherWeeks" class="series-other-weeks" hidden>Интервал в неделях<input id="seriesOtherWeeksInput" type="number" min="1" max="12" inputmode="numeric"></label>');
      this.$('#newBookingDateTimeSection').insertAdjacentHTML('beforeend','<section class="series-summary" id="seriesSummary" hidden><span id="seriesSummaryText"></span><small>Первый визит входит в общее количество.</small><button type="button" id="seriesShowDates">Посмотреть все даты</button><small id="seriesSummaryStatus" role="status"></small><button type="button" id="seriesRetry" hidden>Повторить проверку</button></section>');
      this.form.insertAdjacentHTML('beforeend','<dialog class="series-overlay" id="seriesOverlay" aria-labelledby="seriesOverlayTitle"><div class="series-overlay-panel"><header class="series-overlay-head"><h3 id="seriesOverlayTitle"></h3><button type="button" id="seriesClose" aria-label="Закрыть план">×</button></header><div class="series-overlay-body" id="seriesOverlayBody"></div><footer class="series-overlay-footer" id="seriesOverlayFooter"></footer></div></dialog>');
      this.form.querySelectorAll('[data-series-step]').forEach(button=>this.on(button,'click',()=>this.setValue(count,Number(count.value)+Number(button.dataset.seriesStep),24)));
      this.on(this.$('#seriesCountInput'),'change',event=>this.setValue(count,Number(event.target.value),24));
      this.on(this.$('#seriesCountInput'),'keydown',event=>{if(event.key==='Enter'){event.preventDefault();event.target.blur();}});
      this.form.querySelectorAll('[data-series-interval]').forEach(button=>this.on(button,'click',()=>this.setValue(interval,Number(button.dataset.seriesInterval),12)));
      this.on(this.$('#seriesOtherInterval'),'click',()=>{this.$('#seriesOtherWeeks').hidden=false;this.$('#seriesOtherWeeksInput').value=interval.value;this.$('#seriesOtherWeeksInput').focus();});
      this.on(this.$('#seriesOtherWeeksInput'),'change',event=>this.setValue(interval,Number(event.target.value),12));
      this.on(this.$('#seriesShowDates'),'click',()=>this.open());
      this.on(this.$('#seriesRetry'),'click',()=>void this.preflight());
      this.on(this.$('#seriesClose'),'click',()=>this.close());
      this.on(this.$('#seriesOverlay'),'cancel',event=>{event.preventDefault();event.stopPropagation();this.close();});
      this.on(this.$('#seriesOverlay'),'keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();this.close();}});
      this.on(this.$('#seriesOverlay'),'click',event=>{if(event.target===this.$('#seriesOverlay'))this.close();});
      this.on(this.$('#seriesOverlayBody'),'click',event=>this.clickBody(event));
      this.on(this.$('#seriesOverlayFooter'),'click',event=>this.clickFooter(event));
      this.ownedNodes=[...this.form.querySelectorAll('*')].filter(node=>!existingNodes.has(node)&&existingNodes.has(node.parentElement));
      this.overlay=this.$('#seriesOverlay');
    }
    setValue(select,value,max) {
      if(select.disabled || this.form.dataset.seriesSubmitting) return;
      select.value=String(Math.min(max,Math.max(1,Number.isFinite(value)?Math.round(value):1)));
      select.dispatchEvent(new Event('change',{bubbles:true})); this.sync();
    }
    sync() {
      if(!this.form.isConnected) return;
      const context=this.context(), key=JSON.stringify(context);
      if(key!==this.key) {
        this.key=key; ++this.revision; this.checking=false; this.statuses=[];
        // Explicit per-visit moves survive count, service and cadence edits. Only
        // visits actually removed by reducing the count lose their overrides.
        Object.keys(this.overrides).forEach(index=>{if(Number(index)>=context.count)delete this.overrides[index];});
        if(context.count>1 && !this.$('#newBookingOccurrences').disabled && !this.$('#newBookingRecurrence').hidden && this.plan().length) {
          const revision=this.revision;
          queueMicrotask(()=>{if(revision===this.revision)void this.preflight();});
        }
      }
      const input=this.$('#seriesCountInput');
      if(document.activeElement!==input)input.value=String(context.count);
      this.$('#seriesCountUnit').textContent=visits(context.count).split(' ')[1];
      const disabled=this.$('#newBookingOccurrences').disabled || Boolean(this.form.dataset.seriesSubmitting);
      this.form.querySelectorAll('[data-series-step],#seriesCountInput,[data-series-interval],#seriesOtherInterval,#seriesOtherWeeksInput').forEach(node=>node.disabled=disabled);
      this.$('[data-series-step="-1"]').disabled=disabled||context.count<=1;
      this.$('[data-series-step="1"]').disabled=disabled||context.count>=24;
      this.form.querySelectorAll('[data-series-interval]').forEach(button=>button.setAttribute('aria-pressed',String(Number(button.dataset.seriesInterval)===context.interval)));
      this.$('#seriesOtherInterval').textContent=context.interval>2?`Каждые ${context.interval} ${context.interval<5?'недели':'недель'} · изменить`:'Другой интервал';
      const plan=this.plan(),dates=plan.map(v=>v.date).sort();
      this.$('#seriesSummary').hidden=context.count<=1 || this.$('#newBookingRecurrence').hidden;
      this.$('#seriesSummaryText').textContent=plan.length&&this.form.hasAttribute("data-bt")?
        visits(plan.length)+" · "+compactRange(dates[0],dates.at(-1)):
        plan.length?`Всего ${visits(plan.length)} · ${label(dates[0])} — ${label(dates.at(-1))}`:'Выберите дату и время первого визита';
      this.$('#seriesShowDates').disabled=!plan.length || Boolean(this.form.dataset.seriesSubmitting);
      this.paintStatus();
    }
    ready() { return this.context().count>1 && !this.checking && this.statuses.length===this.context().count && this.statuses.length===this.plan().length && this.statuses.every(status=>status==='free'); }
    statusText() {
      if(this.checking)return 'Проверяем все даты…';
      if(this.ready())return 'Все окна свободны сейчас. Перед созданием проверим снова.';
      if(this.statuses.includes('error'))return 'Проверка недоступна. Повторите после подключения.';
      if(this.statuses.includes('busy'))return 'Есть занятые окна. Откройте список и перенесите их.';
      return 'Даты ещё не проверены';
    }
    paintStatus() {
      this.$('#seriesSummaryStatus').textContent=this.statusText();
      this.$('#seriesRetry').hidden=this.checking || !this.plan().length || this.ready();
      if(this.view==='list' && this.$('#seriesOverlay').open)this.renderList();
    }
    async preflight() {
      const context=this.context(),plan=this.plan(), key=this.key;
      if(context.count<2 || !plan.length || this.$('#newBookingOccurrences').disabled)return false;
      const revision=++this.revision; this.checking=true; this.statuses=Array(plan.length).fill('checking'); this.paintStatus(); this.options.onChange();
      let next=0;
      const results=Array(plan.length),days=new Map();
      const slots=date=>{if(!days.has(date))days.set(date,this.options.getSlots(date,context));return days.get(date);};
      const worker=async()=>{while(next<plan.length){const index=next++;try {const times=await slots(plan[index].date);results[index]=times.includes(plan[index].time)?'free':'busy';}catch{results[index]='error';}}};
      await Promise.all(Array.from({length:Math.min(3,plan.length)},worker));
      if(revision!==this.revision || key!==this.key || !this.form.isConnected)return false;
      for(let i=0;i<plan.length;i++)for(let j=0;j<i;j++)if(intersects(plan[i],plan[j],context.duration,context.buffer||0))results[i]=results[j]='busy';
      this.statuses=results;this.checking=false;this.paintStatus();this.options.onChange();return this.ready();
    }
    open() {this.view='list';this.renderList();this.$('#seriesOverlay').showModal();this.$('#seriesClose').focus();}
    close() {++this.editRevision;this.$('#seriesOverlay').close();this.$('#seriesShowDates').focus();}
    renderList() {
      const body=this.$('#seriesOverlayBody'),scroll=body.scrollTop,focused=document.activeElement?.dataset.seriesEdit;
      this.$('#seriesOverlayTitle').textContent=`Планируемые визиты · ${this.plan().length}`;
      body.innerHTML=`<p class="series-sheet-hint">Нажмите на визит, чтобы изменить его дату или время. Остальные визиты останутся по плану.</p><div class="series-visit-list">${this.plan().map((v,i)=>`<button type="button" class="series-visit ${this.statuses[i]==='busy'?'busy':''}" data-series-edit="${i}"><span class="series-number">${i+1}</span><span><strong>${esc(label(v.date))}</strong><small>${v.time}–${end(v.time,this.context().duration)}</small></span><em>${this.statuses[i]==='busy'?'Занято · изменить':this.statuses[i]==='error'?'Не проверено · изменить':this.statuses[i]==='checking'?'Проверяем…':v.changed?'Перенесён · изменить':'Изменить'}</em></button>`).join('')}</div>`;
      this.$('#seriesOverlayFooter').innerHTML=`<span role="status">${esc(this.statusText())}</span>${this.ready()||this.checking?'':'<button type="button" data-series-retry>Повторить проверку</button>'}<button type="button" data-series-close>Вернуться к записи</button>`;
      if(focused!==undefined)body.querySelector(`[data-series-edit="${focused}"]`)?.focus({preventScroll:true});body.scrollTop=scroll;
    }
    async edit(index) {
      const visit=this.plan()[index];if(!visit)return;
      this.view='edit';this.editIndex=index;this.editDate=visit.date;this.editTime=visit.time;this.editContext=this.context();
      await this.loadEditSlots();
    }
    async loadEditSlots() {
      const revision=++this.editRevision,date=this.editDate,context=this.editContext;
      this.editSlots=[];this.editLoading=true;this.editError=false;this.renderEdit();
      let slots=[];let error=false;
      try {slots=await this.options.getSlots(date,context);}catch{error=true;}
      if(revision!==this.editRevision || !this.form.isConnected || !this.$('#seriesOverlay').open)return;
      // A date can be before or after its former neighbours; identity is preserved.
      this.editSlots=slots.filter(time=>!this.plan().some((v,i)=>i!==this.editIndex&&intersects({date,time},v,context.duration,context.buffer||0)));
      this.editError=error;this.editLoading=false;
      if(!this.editSlots.includes(this.editTime))this.editTime='';
      this.renderEdit();
    }
    renderEdit() {
      this.$('#seriesOverlayTitle').textContent=`${this.editIndex+1}-й визит`;
      const body=this.$('#seriesOverlayBody'),footer=this.$('#seriesOverlayFooter');
      const state=this.editLoading?'Загружаем свободное время…':this.editError?'Не удалось проверить время. Повторите проверку.':'Свободного времени нет. Выберите другую дату.';
      if(this.view==='times') {
        body.innerHTML=`<p class="series-sheet-hint">${esc(label(this.editDate))}. Выберите начало; конец рассчитан по длительности.</p><div class="series-time-list">${this.editSlots.length?this.editSlots.map(time=>`<button type="button" data-series-time="${time}" aria-label="С ${time} до ${end(time,this.editContext.duration)}">${time}–${end(time,this.editContext.duration)}</button>`).join(''):`<p role="status">${state}</p>`}</div>`;
        footer.innerHTML='<button type="button" data-series-back>Назад к визиту</button>'+(this.editError?'<button type="button" data-series-edit-retry>Повторить проверку</button>':'');return;
      }
      body.innerHTML=`<p class="series-sheet-hint">Изменится только этот визит. Остальные даты останутся по плану.</p><label class="series-edit-field">Дата визита<input id="seriesEditDate" type="date" value="${esc(this.editDate)}" min="${esc(this.editContext.minDate||'')}" max="${esc(this.editContext.maxDate||'')}"></label><button type="button" class="series-time-field" data-series-open-times><span>Время визита</span><strong>${this.editTime?`${this.editTime}–${end(this.editTime,this.editContext.duration)}`:'Выберите время'}</strong><em>Изменить</em></button>${this.editSlots.length?'':`<p class="series-sheet-hint" role="status">${state}</p>`}`;
      footer.innerHTML='<button type="button" data-series-back>Назад к списку</button>'+(this.editError?'<button type="button" data-series-edit-retry>Повторить проверку</button>':'')+`<button type="button" data-series-apply ${!this.editSlots.includes(this.editTime)||this.editLoading?'disabled':''}>Применить к плану</button>`;
      this.on(this.$('#seriesEditDate'),'change',event=>{this.editDate=event.target.value;this.editTime='';void this.loadEditSlots();});
    }
    clickBody(event) {
      const row=event.target.closest('[data-series-edit]');if(row){void this.edit(Number(row.dataset.seriesEdit));return;}
      if(event.target.closest('[data-series-open-times]')){this.view='times';this.renderEdit();return;}
      const time=event.target.closest('[data-series-time]');if(time){this.editTime=time.dataset.seriesTime;this.view='edit';this.renderEdit();}
    }
    clickFooter(event) {
      if(event.target.closest('[data-series-close]')){this.close();return;}
      if(event.target.closest('[data-series-retry]')){void this.preflight();return;}
      if(event.target.closest('[data-series-edit-retry]')){void this.loadEditSlots();return;}
      if(event.target.closest('[data-series-back]')){++this.editRevision;if(this.view==='times'){this.view='edit';this.renderEdit();}else{this.view='list';this.renderList();}return;}
      if(!event.target.closest('[data-series-apply]') || !this.editSlots.includes(this.editTime))return;
      this.overrides[this.editIndex]={date:this.editDate,time:this.editTime};this.view='list';
      this.options.onPlanChange?.(this.serialize());void this.preflight();this.renderList();
    }
  }
  window.PrimeTimeRepeatSeries=Object.freeze({
    buildPlan,intersects,
    mount(options){if(active?.form===options.form&&active.options.scopeToken===options.scopeToken)return active;active?.destroy();active=new SeriesPlan(options);return active;},
    current(form){return active?.form===form?active:null;}
  });
})();
