// One canonical SDK session for Pro. Never import sessions from other SDK clients.
// The marker only routes subsequent page loads. It is not proof of identity.
(function(global){
  'use strict';
  const tag='minuta-pro-create-v1';
  function keyFor(url){return 'sb-'+new URL(url).hostname.split('.')[0]+'-auth-token';}
  function transaction(key,update){
    return new Promise((resolve,reject)=>{
      const open=indexedDB.open('minuta-pro-session',1);
      open.onupgradeneeded=()=>open.result.createObjectStore('sdk');
      open.onerror=open.onblocked=()=>reject(Error('storage unavailable'));
      open.onsuccess=()=>{
        const db=open.result;
        const tx=db.transaction('sdk',update?'readwrite':'readonly');
        const store=tx.objectStore('sdk'),read=store.get(key);
        let value;
        read.onsuccess=()=>{
          value=read.result;
          if(!update)return;
          try{
            value=update(value);
            if(value)store.put(value,key);else store.delete(key);
          }catch{tx.abort();}
        };
        tx.oncomplete=()=>resolve(value);
        tx.onabort=()=>reject(Error('session changed'));
        db.close();
      };
    });
  }
  function adapter(url,worker=false){
    const legacy=keyFor(url),storageKey=legacy+'-pro-v1';
    let identity=null,epoch='',revision='',forgotten=false,login=false;
    const safeUser=value=>{
      const s=JSON.parse(value);
      return s.access_token && s.refresh_token && s.user?.id;
    };
    const storage={
      async getItem(key){
        const row=await transaction(key);
        if(key===storageKey){
          if(forgotten && row?.value)return null;
          if(row?.value && (!safeUser(row.value)||(!worker&&(localStorage.getItem(legacy)||localStorage.getItem(storageKey)!=='idb'))))throw Error('session unavailable');
          if(worker && epoch && row?.epoch!==epoch){if(!row?.value)return null;throw Error('session changed');}
          epoch=row?.epoch||'';
          revision=row?.revision||'';
          identity=row?.value?{user:JSON.parse(row.value).user}:null;
        }
        return row?.value??null;
      },
      async setItem(key,value){
        if(key!==storageKey){await transaction(key,()=>({value}));return;}
        const user=safeUser(value);
        if(!user || (!login && (!epoch || identity?.user?.id!==user || forgotten)))throw Error('session changed');
        if(!worker){
          if(localStorage.getItem(legacy))throw Error('ambiguous session');
          localStorage.setItem(storageKey,'idb');
        }
        const expected=revision,signingIn=login;
        const row=await transaction(key,old=>{
          if((old?.revision||'')!==expected || (forgotten && old?.value))throw Error();
          const same=old?.value && safeUser(old.value)===user;
          if(!signingIn && !same)throw Error();
          return {value,epoch:same&&!signingIn?old.epoch:crypto.randomUUID(),revision:crypto.randomUUID()};
        });
        login=false;forgotten=false;epoch=row.epoch;revision=row.revision;identity={user:JSON.parse(value).user};
      },
      async removeItem(key){
        if(key!==storageKey){await transaction(key,()=>null);return;}
        const expected=revision;
        identity=null;login=false;
        await transaction(key,old=>{
          if(old && !old.value)return old;
          if((old?.revision||'')!==expected)throw Error();
          return {revision:crypto.randomUUID()};
        }).then(row=>{revision=row.revision;epoch='';});
      },
      beginLogin(){if(!worker){login=true;forgotten=false;}},
      forget(){forgotten=true;login=false;identity=null;},
      cachedSession(){return identity?{user:{...identity.user}}:null;},
      async current(user,id){
        if(!id || id!==epoch || forgotten)return false;
        const row=await transaction(storageKey);
        return row?.epoch===id && !!row.value && safeUser(row.value)===user;
      },
      epoch:()=>epoch
    };
    return {storageKey,storage};
  }
  function page(url,provider=false){
    const old=keyFor(url),key=old+'-pro-v1';
    const selected=localStorage.getItem(key);
    const legacy=localStorage.getItem(old)||localStorage.getItem(old+'-code-verifier');
    if(selected && (selected!=='idb'||legacy||!global.indexedDB))throw Error('ambiguous session');
    if(!selected && (!provider || legacy || !global.indexedDB || !navigator.locks ||
       !navigator.serviceWorker || !global.SyncManager))return null;
    const mode=adapter(url);
    if(provider && /(?:[?#&](?:code|access_token)=)/.test(global.location?.href||''))mode.storage.beginLogin();
    return mode;
  }
  function binding(storage,scope,services,item,zone){
    const epoch=storage.epoch?.();
    const service=services.find(s=>s.id===item.serviceId);
    if(!epoch || !scope?.org || scope.user!==item.userId || !scope.role || !service?.active ||
      service.performer_id!==scope.user || service.organization_id!==scope.org ||
      (service.duration_minutes===1 && item.durationMinutes>1))return null;
    return {epoch,org:scope.org,role:scope.role,manage:scope.manage,duration:service.duration_minutes,price:service.price_rub,zone};
  }
  async function schedule(){
    try{
      const registration=await navigator.serviceWorker?.getRegistration();
      if(registration?.active && registration.sync)await registration.sync.register(tag);
    }catch{/* Page-based replay remains available. */}
  }
  global.MinutaBookingBackground={tag,adapter,page,schedule,binding};
})(globalThis);
