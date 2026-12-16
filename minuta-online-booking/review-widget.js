// Public, read-only embed. Never read or transmit a signed-in visitor's session.
(function(){
  'use strict';
  const slug=new URL(location.href).searchParams.get('org');
  const key=new URL(location.href).searchParams.get('key');
  const root=document.getElementById('reviews');
  function node(tag,text){const el=document.createElement(tag);el.textContent=text;return el}
  async function load(){
    root.replaceChildren(node('p','Загружаем отзывы…'));
    if(!/^[a-z0-9][a-z0-9-]{2,62}$/.test(slug||'')||!/^[a-f0-9]{64}$/.test(key||'')){root.textContent='Обновите код виджета.';return}
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      const {supabaseUrl,supabaseKey}=window.MINUTA_CONFIG;
      const response=await fetch(new URL('/rest/v1/rpc/get_minuta_review_widget',supabaseUrl),{
        method:'POST',credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',
        headers:{apikey:supabaseKey,'Content-Type':'application/json'},
        body:JSON.stringify({p_slug:slug,p_key:key}),signal:controller.signal});
      if(!response.ok)throw Error('unavailable');
      const rows=await response.json();
      if(!Array.isArray(rows)||rows.length>12)throw Error('invalid');
      const cards=rows.map(r=>{
        if(!Number.isInteger(r.rating)||r.rating<1||r.rating>5||!Number.isFinite(Date.parse(r.created_at))||
          typeof r.service_name!=='string'||typeof r.review_text!=='string')throw Error('invalid');
        const card=document.createElement('article');
        const stars=node('strong','★'.repeat(r.rating)+'☆'.repeat(5-r.rating));
        stars.setAttribute('aria-label','Оценка '+r.rating+' из 5');
        card.append(stars,node('small',r.service_name+' · '+new Date(r.created_at).toLocaleDateString('ru-RU')));
        if(r.review_text)card.append(node('p',r.review_text));
        return card;
      });
      root.replaceChildren(...(cards.length?cards:[node('p','Пока нет опубликованных отзывов.')]));
    }catch{
      const retry=node('button','Повторить');
      retry.addEventListener('click',load,{once:true});
      root.replaceChildren(node('p','Не удалось загрузить отзывы.'),retry);
    }finally{clearTimeout(timer)}
  }
  window.addEventListener('pageshow',e=>{if(e.persisted)void load()});
  void load();
})();
