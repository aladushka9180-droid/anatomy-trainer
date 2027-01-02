(() => {
  const startsAt='2031-01-06T17:00:00+04:00',endsAt='2031-01-06T18:00:00+04:00',expiresAt='2031-01-06T16:45:00+04:00';
  const date='2031-01-06', locationId='office',serviceId='back';
  const base={role:'owner',capabilities:{read:true,publish:true,edit:true,remove:true,settings:true,stats:true,share:true,waitlist:false},timeZone:'Europe/Samara',today:date,date,locationId,serviceId,
    settings:{discount:20,minPrice:150000,lead:15,afterCancel:true,bonuses:true,transfer:'reprice',revision:'s1'},
    services:[{id:'back',name:'Массаж спины',price:250000,duration:60,cost:60000}],locations:[{id:'office',name:'Кабинет'}],
    slots:['16:00','17:00','18:00','18:30','19:00','19:30','20:00','20:30','21:00'].map(time=>({time,minLead:15,maxLead:60,startsAt:date+'T'+time+':00+04:00',endsAt:date+'T'+(Number(time.slice(0,2))+1)+time.slice(2)+':00+04:00'})),
    offers:[{offerId:'one',revision:'r1',startsAt,endsAt,expiresAt,lead:15,minLead:15,maxLead:60,date,locationId,serviceId,name:'Массаж спины',time:'17:00',deadline:'16:45',duration:60,base:250000,price:200000,state:'active',url:'https://test.invalid/offer',views:24,clicks:7}],
    stats:{period:'Декабрь 2030',published:18,booked:14,completed:13,revenue:2600000,discount:650000,perHour:121000,previousPerHour:110000}};
  let state={scope:'fixture',base,calls:[],read:()=>structuredClone(base),write:()=>{throw Error('disabled')}};
  const api=MinutaHotWindows.mount({scope:()=>state.scope,read:params=>state.read(params),write:cmd=>{state.calls.push(cmd);return state.write(cmd)},allowedUrl:u=>u==='https://test.invalid/offer'});
  Object.assign(globalThis,{fixture:state,api});
})();
