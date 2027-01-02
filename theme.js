/* Colors. A theme is three colors: menu and buttons, page, and cards. Everything else is worked out from them, so text stays readable
 * with any choice. Loaded first on every page, so nothing flashes. Saved on this device. */
const Theme=(()=>{
  const root=document.documentElement,READY=['classic','soft','navy'],BASE=['#22282C','#E0E6EA','#FFFFFF'],DARK='#22282C',WHITE='#FFFFFF';
  const isHex=h=>/^#[0-9a-f]{6}$/i.test(h),part=(h,i)=>parseInt(h.slice(i,i+2),16);
  const mix=(a,b,t)=>'#'+[1,3,5].map(i=>Math.round(part(a,i)*(1-t)+part(b,i)*t).toString(16).padStart(2,'0')).join('').toUpperCase();
  const lum=h=>[1,3,5].map(i=>part(h,i)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);
  const ratio=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
  const inkOn=bg=>{const best=ratio(DARK,bg)>=ratio(WHITE,bg)?DARK:WHITE;return ratio(best,bg)>=4.6?best:ratio('#000000',bg)>ratio(WHITE,bg)?'#000000':WHITE;};
  const until=(c,to,ok)=>{for(let t=0;t<1;t+=.05){const m=mix(c,to,t);if(ok(m))return m;}return to;};      // moves c toward "to" until it passes
  const clear=(c,to,bgs,min)=>until(c,to,m=>bgs.every(b=>ratio(m,b)>=min));
  const lift=(c,ink,t)=>{const to=lum(c)>.8?DARK:WHITE,a=lum(c)>.8?t*.5:lum(c)>.2?t*2:t;return until(mix(c,to,a),c,m=>ratio(ink,m)>=4.6);};
  function vars([strong,page,card]){
    const ink=inkOn(card),dark=lum(card)<.18,on=inkOn(strong),near=t=>until(mix(card,page,t),card,m=>ratio(ink,m)>=Math.max(4.6,ratio(ink,card)*.62));
    const shell=near(.58),sub=near(.3),tile=near(.12),tile2=near(.75),hov=until(mix(card,ink,.06),card,m=>ratio(ink,m)>=4.6),flat=[card,shell,sub,tile,tile2,hov];
    const soft=clear(mix(ink,card,.42),ink,flat,4.6),accent=clear(strong,ink,[card],3),railOn=lift(strong,on,.2),a=(h,t)=>`rgba(${[1,3,5].map(i=>part(h,i))},${t})`;
    const railSoft=clear(mix(on,strong,.28),on,[strong],4.6),day=lift(strong,on,.1),paint=c=>`linear-gradient(${c},${c})`,edge=mix(card,ink,.2);
    return {panel:card,bg:page,bg2:page,shell,sub,ink,soft,hair:mix(card,ink,.1),edge,red:clear(dark?'#FFB4AB':'#A8453B',ink,flat,4.6),
      hov,off:mix(card,ink,.26),faint:near(.06),'faint-ink':soft,dash:mix(card,ink,.45),dots:mix(card,ink,.15),bar:accent,line:accent,
      sh:dark?'0,0,0':'34,40,44',ln:[1,3,5].map(i=>part(mix(ink,card,.4),i)).join(),veil:dark?'rgba(0,0,0,.5)':'rgba(34,40,44,.32)',accent,'accent-ink':inkOn(accent),
      key:paint(strong),'key-ink':on,keyhov:paint(until(mix(strong,lum(strong)<.1?WHITE:on,.1),strong,m=>ratio(on,m)>=4.5)),keysh:`0 3px 8px rgba(34,40,44,.14)${ratio(strong,card)<1.4?`,inset 0 0 0 1px ${edge}`:''}`,
      rail:strong,'rail-ink':on,'rail-soft':railSoft,'rail-on':railOn,'rail-onsh':'none','rail-bad':clear(lum(strong)<.18?'#FFB4AB':'#A8453B',on,[strong],4.5),badge:on,'badge-ink':strong,
      tile,tile2,feat:strong,'feat-ink':on,'feat-soft':clear(mix(on,strong,.2),on,[strong,day],4.6),'feat-arrow':a(on===WHITE?WHITE:lum(strong)>.8?DARK:WHITE,on===WHITE?.14:.4),'feat-day':day,
      hot:strong,hotsh:ratio(strong,card)<1.4?`inset 0 0 0 1px ${edge}`:'none'};
  }
  const get=k=>{try{return localStorage.getItem(k);}catch(e){return null;}},put=(k,v)=>{try{v==null?localStorage.removeItem(k):localStorage.setItem(k,v);}catch(e){}};
  const name=()=>{const t=get('mendia_theme');return READY.includes(t)||t==='own'?t:'';};
  function colors(){try{const c=JSON.parse(get('mendia_colors'));if(Array.isArray(c)&&c.length===3&&c.every(isHex))return c;}catch(e){}return [...BASE];}
  let set=[];
  function apply(){
    const t=name();set.forEach(k=>root.style.removeProperty(k));set=[];root.style.colorScheme='';
    READY.includes(t)?root.dataset.theme=t:delete root.dataset.theme;
    if(t!=='own')return;
    const c=colors(),v=vars(c);for(const k in v){root.style.setProperty('--'+k,v[k]);set.push('--'+k);}
    root.style.colorScheme=lum(c[2])<.18?'dark':'light';
  }
  // The old default was saved as if someone had picked it. Anything picked since then is kept.
  if(get('mendia_theme')==='soft'&&!get('mendia_picked'))put('mendia_theme',null);
  apply();
  return {name,colors,vars,ratio,BASE,apply,
    pick(t){put('mendia_picked','1');put('mendia_theme',t||null);apply();},
    own(c){put('mendia_picked','1');put('mendia_colors',JSON.stringify(c));put('mendia_theme',String(c)===String(BASE)?null:'own');apply();}};
})();
