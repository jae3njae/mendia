/* Content hub: Ideas, Messaging and Insights.
 * These live in their own tables (schema-v3.sql), one row per item. Claude and Muse add rows
 * through the connector, so nothing they do can overwrite the workspace saved by index.html. */
const hub={items:[],insights:[],messages:[],syncs:[],state:'out',kind:'idea',account:'',status:'open',cat:'',q:'',msgKind:'',msgStatus:'new',insAcct:'',editing:null};
const $=id=>document.getElementById(id);
const escA=s=>escH(s==null?'':s).replace(/"/g,'&quot;').replace(/'/g,'&#39;');
const safeUrl=u=>/^https?:\/\//i.test(u||'')?u:'';
const STATUS_NAME={idea:'Idea',next:'Up next',filming:'Filming',editing:'Editing',posted:'Posted',archived:'Archived'};
const SOURCE_NAME={claude:'Claude',muse:'Muse',you:'You'};
const srcName=s=>SOURCE_NAME[s]||s;
const num=n=>n==null?'–':Number(n).toLocaleString();
const dayName=k=>new Date(k+'T12:00').toLocaleDateString([],{month:'short',day:'numeric'});
function ago(t){
  const m=Math.max(0,Math.round((Date.now()-new Date(t))/6e4));
  if(m<60)return m<2?'just now':m+' min ago';
  if(m<1440)return Math.round(m/60)+' hr ago';
  const d=Math.round(m/1440);return d===1?'yesterday':d+' days ago';
}
let toastT;
function toast(t){const e=$('hubToast');e.textContent=t;e.style.display='block';clearTimeout(toastT);toastT=setTimeout(()=>e.style.display='none',4000);}

/* ---------- load ---------- */
async function fetchAll(table,order,cols='*'){
  let out=[];
  for(let from=0;;from+=1000){
    const {data,error}=await supabaseC.from(table).select(cols).eq('workspace_id',wsId).order(order,{ascending:false}).order('id').range(from,from+999);
    if(error)throw error;
    out=out.concat(data);
    if(data.length<1000)return out;
  }
}
let hubReq=0;
async function hubLoad(){
  const req=++hubReq;
  if(!supabaseC||!authUser||!wsId){Object.assign(hub,{items:[],insights:[],messages:[],syncs:[],state:'out'});hubRender();return;}
  if(RO){Object.assign(hub,{items:[],insights:[],messages:[],syncs:[],state:'ro'});hubRender();return;}
  try{
    const [items,insights,messages,syncs]=await Promise.all([
      fetchAll('hub_items','created_at'),fetchAll('hub_insights','captured_on'),fetchAll('hub_messages','received_at'),
      supabaseC.from('hub_syncs').select('*').eq('workspace_id',wsId).order('created_at',{ascending:false}).limit(10).then(r=>{if(r.error)throw r.error;return r.data;})]);
    if(req!==hubReq)return;
    Object.assign(hub,{items,insights,messages,syncs,state:'ready'});
  }catch(e){
    if(req!==hubReq)return;
    console.error(e);
    // Missing table: schema-v3.sql hasn't been run yet.
    hub.state=(e.code==='PGRST205'||e.code==='42P01')?'setup':(hub.state==='ready'?'ready':'error');
    if(hub.state==='ready')toast('Could not refresh. Showing what was loaded before.');
  }
  hubRender();
}
function hubRender(){renderIdeas();renderMessages();renderInsights();renderCal();}
function hubBlocked(el){
  const s={out:['Log in to see your hub','Your ideas, messages and insights are saved to your account.','<button class="btn primary" onclick="openAuth()">Log in</button>'],
    setup:['One database step left','Run schema-v3.sql in the Supabase SQL editor, then reload this page.',''],
    ro:['Only the owner can see this','Shared links show the calendar, inventory and brainstorm board.',''],
    error:['Could not load your hub','Check your connection and that the Supabase project is running.','<button class="btn" onclick="hubLoad()">Try again</button>']}[hub.state];
  if(!s)return false;
  el.innerHTML=`<div class="hub-empty"><b>${s[0]}</b><p>${s[1]}</p>${s[2]}</div>`;
  return true;
}
const accounts=()=>[...new Set([...hub.items,...hub.insights,...hub.messages].map(i=>i.account).filter(Boolean))].sort();
function fillSelect(el,opts,val){
  el.innerHTML=opts.map(([v,t])=>`<option value="${escA(v)}">${escH(t)}</option>`).join('');
  el.value=val;
}
function lastPull(...what){
  const s=hub.syncs.find(x=>what.some(w=>x.what.includes(w)));
  return s?`Last pull: ${srcName(s.source)}, ${ago(s.created_at)}`:'Nothing pulled yet';
}
async function patch(table,row,change){
  const old={};for(const k in change)old[k]=row[k];
  Object.assign(row,change);hubRender();
  const {error}=await supabaseC.from(table).update(change).eq('id',row.id);
  if(error){console.error(error);Object.assign(row,old);hubRender();toast('That change did not save. Try again.');return false;}
  return true;
}
const patchItem=(row,change)=>patch('hub_items',row,{...change,edited:true,updated_at:new Date().toISOString()});

/* ---------- ideas ---------- */
const postOf=i=>posts.find(p=>p.hubId===i.id);
function renderIdeas(){
  const body=$('ideaBody');
  document.querySelectorAll('#hubKind button').forEach(b=>b.classList.toggle('on',b.dataset.k===hub.kind));
  const ready=hub.state==='ready';
  $('ideaTools').style.display=ready?'':'none';
  $('ideaAnn').textContent=ready?lastPull('ideas','saves','trends'):'';
  if(hubBlocked(body))return;
  fillSelect($('ideaAcct'),[['','Both accounts'],...accounts().map(a=>[a,a])],hub.account);
  $('ideaStatus').style.display=hub.kind==='idea'?'':'none';
  $('ideaStatus').value=hub.status;
  const cats=[...new Set(hub.items.filter(i=>i.kind==='save').map(i=>i.category).filter(Boolean))].sort();
  $('ideaCat').style.display=hub.kind==='save'?'':'none';
  fillSelect($('ideaCat'),[['','Every group'],...cats.map(c=>[c,c])],hub.cat);
  const q=hub.q.toLowerCase();
  let list=hub.items.filter(i=>i.kind===hub.kind&&(!hub.account||!i.account||i.account===hub.account)
    &&(!q||[i.title,i.hook,i.body,i.creator,i.theme].join(' ').toLowerCase().includes(q)));
  if(hub.kind==='idea')list=list.filter(i=>hub.status==='open'?!['posted','archived'].includes(i.status):i.status===hub.status);
  else list=list.filter(i=>i.status!=='archived'&&(hub.kind!=='save'||!hub.cat||i.category===hub.cat));
  if(hub.kind==='idea'){
    const rank={next:0,filming:0,editing:0};
    list.sort((a,b)=>(rank[a.status]??1)-(rank[b.status]??1)||(a.film_order??1e9)-(b.film_order??1e9));
  }
  if(!list.length){
    const any=hub.items.some(i=>i.kind===hub.kind);
    body.innerHTML=`<div class="hub-empty"><b>${any?'Nothing matches':'Nothing here yet'}</b><p>${any?'Try another account, status or search.':'Connect Claude and Muse to fill this in, or add your own idea.'}</p>${any?'':'<button class="btn" onclick="openConnect()">Connect Claude and Muse</button>'}</div>`;
    return;
  }
  if(hub.kind==='idea'){
    body.innerHTML='<div class="inv-grid ideas">'+list.map(i=>`<button class="icard${['next','filming','editing'].includes(i.status)?' hot':''}" data-id="${i.id}">
      <span class="m"><span>${escH(i.account)}</span><span>${STATUS_NAME[i.status]}</span></span>
      <h3>${escH(i.title)}</h3><p>${escH(i.hook||i.why||i.body)}</p>
      <span class="m"><span>${escH([i.format,i.length].filter(Boolean).join(', '))}</span><span>${i.planned_date?dayName(i.planned_date):''}</span></span></button>`).join('')+'</div>';
    body.querySelectorAll('.icard').forEach(b=>b.addEventListener('click',()=>openIdea(b.dataset.id)));
    return;
  }
  body.innerHTML='<div class="rows">'+list.map(i=>{
    const u=safeUrl(i.url);
    return `<div class="hrow"><div><b>${escH(i.title)}</b><p>${escH(i.hook||i.body)}</p>
      <div class="m">${escH([i.creator&&'@'+i.creator.replace(/^@/,''),i.category,i.theme,i.format].filter(Boolean).join(' · '))}</div></div>
      <div class="acts">${u?`<a class="btn sm" href="${escA(u)}" target="_blank" rel="noopener noreferrer">Open</a>`:''}
      <button class="btn sm" data-a="idea" data-id="${i.id}">Make an idea</button><button class="btn sm" data-a="hide" data-id="${i.id}">Archive</button></div></div>`;}).join('')+'</div>';
  body.querySelectorAll('[data-a]').forEach(b=>b.addEventListener('click',()=>{
    const i=hub.items.find(x=>x.id===b.dataset.id);
    if(b.dataset.a==='hide')patchItem(i,{status:'archived'});
    else openIdea(null,{title:i.title,account:i.account,url:i.url,format:i.format,why:i.kind==='trend'?'From the trend: '+i.title:(i.creator?'Inspired by @'+i.creator.replace(/^@/,''):'')});
  }));
}
function openIdea(id,seed){
  if(hub.state!=='ready'){openAuth();return;}
  const i=id?hub.items.find(x=>x.id===id):null;
  hub.editing=i;
  const v=i||{status:'idea',account:hub.account,...seed};
  $('hTitle').textContent=i?'Idea':'New idea';
  $('hName').value=v.title||'';$('hHook').value=v.hook||'';$('hBeats').value=(v.beats||[]).join('\n');
  $('hBody').value=v.body||'';$('hAcct').value=v.account||'';$('hStat').value=v.status;$('hFmt').value=v.format||'';
  $('hDate').value=v.planned_date||'';$('hUrl').value=v.url||'';$('hWhy').value=v.why||'';
  $('hAccts').innerHTML=accounts().map(a=>`<option value="${escA(a)}">`).join('');
  $('hMsg').textContent='';
  const inCal=i&&postOf(i);
  $('hPost').style.display=i?'':'none';$('hPost').disabled=!!inCal;
  $('hPost').textContent=inCal?'Already in inventory':'Add to calendar';
  $('hArch').style.display=i?'':'none';$('hArch').textContent=v.status==='archived'?'Restore':'Archive';
  $('hubOverlay').classList.add('on');$('hName').focus();
}
function closeIdea(){$('hubOverlay').classList.remove('on');hub.editing=null;}
const normAcct=a=>a.trim()?'@'+a.trim().replace(/^@+/,'').toLowerCase():'';
async function saveIdea(){
  const f={title:$('hName').value.trim(),hook:$('hHook').value.trim(),beats:$('hBeats').value.split('\n').map(s=>s.trim()).filter(Boolean),
    body:$('hBody').value.trim(),account:normAcct($('hAcct').value),status:$('hStat').value,format:$('hFmt').value.trim(),
    planned_date:$('hDate').value||null,url:$('hUrl').value.trim(),why:$('hWhy').value.trim()};
  if(!f.title){$('hMsg').textContent='Give the idea a title.';return null;}
  if(f.url&&!safeUrl(f.url)){$('hMsg').textContent='The link needs to start with https://';return null;}
  if(hub.editing){const i=hub.editing;return await patchItem(i,f)?i:null;}
  const {data,error}=await supabaseC.from('hub_items').insert({...f,workspace_id:wsId,kind:'idea',external_id:'you:'+crypto.randomUUID(),source:'you',edited:true}).select().single();
  if(error){console.error(error);$('hMsg').textContent='That did not save. Try again.';return null;}
  hub.items.unshift(data);hubRender();return data;
}
async function saveIdeaClose(){if(await saveIdea())closeIdea();}
async function archiveIdea(){const i=hub.editing;closeIdea();await patchItem(i,{status:i.status==='archived'?'idea':'archived'});}
/* The idea becomes a normal Mendia post, linked back by hubId. */
async function ideaToPost(){
  const i=await saveIdea();
  if(!i||postOf(i))return;
  const p=P(i.title,i.body||i.hook||'—',i.tags.length?i.tags:['#draft'],0,i.format||'Post',i.planned_date,null,null);
  p.hubId=i.id;posts.push(p);commit();closeIdea();renderAll();
  toast(i.planned_date?'Scheduled for '+dayName(i.planned_date):'Added to Inventory. Drag it onto a date in Calendar.');
}
/* Planned ideas that aren't posts yet, drawn dashed on the calendar. Called by renderCal(). */
function hubSuggestions(key){
  return calFilter!=='all'?[]:hub.items.filter(i=>i.kind==='idea'&&i.planned_date===key&&!['archived','posted'].includes(i.status)&&!postOf(i));
}

/* ---------- messaging ---------- */
function renderMessages(){
  const body=$('msgBody'),ready=hub.state==='ready';
  const waiting=hub.messages.filter(m=>m.status==='new').length;
  $('msgCount').textContent=ready&&waiting?waiting:'';
  $('msgTools').style.display=ready?'':'none';
  $('msgAnn').textContent=ready?lastPull('messages'):'';
  if(hubBlocked(body))return;
  document.querySelectorAll('#msgKind button').forEach(b=>b.classList.toggle('on',b.dataset.k===hub.msgKind));
  document.querySelectorAll('#msgStat button').forEach(b=>b.classList.toggle('on',b.dataset.k===hub.msgStatus));
  const list=hub.messages.filter(m=>m.status===hub.msgStatus&&(!hub.msgKind||m.kind===hub.msgKind));
  if(!list.length){
    body.innerHTML=`<div class="hub-empty"><b>${hub.messages.length?'Nothing here':'No messages yet'}</b><p>${hub.messages.length?'You are caught up in this view.':'Once Muse is connected, DMs and comments that need a reply show up here.'}</p></div>`;
    return;
  }
  body.innerHTML='<div class="rows">'+list.map(m=>{
    const u=safeUrl(m.url)||(m.kind==='dm'?'https://www.instagram.com/direct/inbox/':'');
    return `<div class="hrow" data-id="${m.id}"><div><b>${escH(m.person)}</b>
      <div class="m">${m.kind==='dm'?'DM':'Comment'} to ${escH(m.account)}${m.post_title?' on “'+escH(m.post_title)+'”':''}, ${ago(m.received_at)}</div>
      <p>${escH(m.text)}</p>${m.draft_reply?`<div class="draft"><div class="m">Suggested reply</div><p>${escH(m.draft_reply)}</p></div>`:''}</div>
      <div class="acts">${m.draft_reply?'<button class="btn sm" data-a="copy">Copy reply</button>':''}${u?`<a class="btn sm" href="${escA(u)}" target="_blank" rel="noopener noreferrer">Open in Instagram</a>`:''}
      ${m.status==='new'?'<button class="btn sm" data-a="replied">Mark replied</button><button class="btn sm" data-a="done">No reply needed</button>':'<button class="btn sm" data-a="new">Move back to new</button>'}</div></div>`;}).join('')+'</div>';
  body.querySelectorAll('[data-a]').forEach(b=>b.addEventListener('click',async()=>{
    const m=hub.messages.find(x=>x.id===b.closest('.hrow').dataset.id);
    if(b.dataset.a==='copy'){copyText(m.draft_reply);return;}
    patch('hub_messages',m,{status:b.dataset.a});
  }));
}
async function copyText(t){try{await navigator.clipboard.writeText(t);toast('Copied');}catch(e){toast('Copy was blocked. Select the text and copy it.');}}

/* ---------- insights ---------- */
function renderInsights(){
  const body=$('insBody'),ready=hub.state==='ready';
  $('insAnn').textContent=ready?lastPull('insights'):'';
  $('insAcct').style.display=ready&&hub.insights.length?'':'none';
  if(hubBlocked(body))return;
  const accts=[...new Set(hub.insights.map(r=>r.account))].sort();
  if(!accts.length){body.innerHTML='<div class="hub-empty"><b>No numbers yet</b><p>Muse can read how each account and post is doing and add it here every week.</p><button class="btn" onclick="openConnect()">Connect Claude and Muse</button></div>';return;}
  if(!accts.includes(hub.insAcct))hub.insAcct=accts[0];
  fillSelect($('insAcct'),accts.map(a=>[a,a]),hub.insAcct);
  const mine=hub.insights.filter(r=>r.account===hub.insAcct);
  const days=mine.filter(r=>r.scope==='account').sort((a,b)=>a.captured_on<b.captured_on?-1:1);
  const latest=new Map();
  mine.filter(r=>r.scope==='post').sort((a,b)=>a.captured_on<b.captured_on?-1:1).forEach(r=>latest.set(r.external_id,r));
  const top=[...latest.values()].sort((a,b)=>(b.views??-1)-(a.views??-1));
  const last=days[days.length-1],prev=days[days.length-2];
  const tiles=last?['followers','views','reach','likes','comments','shares','saves'].filter(k=>last[k]!=null).map(k=>{
    const d=prev&&prev[k]!=null?last[k]-prev[k]:null;
    return `<div class="tile"><span>${k[0].toUpperCase()+k.slice(1)}</span><b>${num(last[k])}</b>${d==null?'':`<span class="m mono" style="font-size:10.5px">${d>0?'+':''}${num(d)} since ${dayName(prev.captured_on)}</span>`}</div>`;}).join(''):'';
  const max=Math.max(1,...top.map(r=>r.views||0));
  const fol=days.filter(d=>d.followers!=null);
  body.innerHTML=(tiles?`<div class="tiles">${tiles}</div>`:'')+(fol.length>1?'<h2 class="hub-h">Followers</h2><div class="linechart" id="folChart"></div>':'')+
    (top.length?`<h2 class="hub-h">Posts by views</h2><div class="tscroll"><table class="itable"><thead><tr><th>Post</th><th>Views</th><th>Likes</th><th>Comments</th><th class="opt">Shares</th><th class="opt">Saves</th></tr></thead><tbody>${
      top.map(r=>{const u=safeUrl(r.url);return `<tr><td>${u?`<a href="${escA(u)}" target="_blank" rel="noopener noreferrer">${escH(r.title||r.url)}</a>`:escH(r.title)}<div class="mono" style="font-size:10.5px">${escH([r.format,r.posted_on&&dayName(r.posted_on)].filter(Boolean).join(', '))}</div>${r.views!=null?`<span class="bar" style="width:${(100*r.views/max).toFixed(1)}%"></span>`:''}</td><td>${num(r.views)}</td><td>${num(r.likes)}</td><td>${num(r.comments)}</td><td class="opt">${num(r.shares)}</td><td class="opt">${num(r.saves)}</td></tr>`;}).join('')}</tbody></table></div>`:'');
  if(fol.length>1)drawLine($('folChart'),fol.map(d=>({x:d.captured_on,y:d.followers})));
}
function drawLine(el,pts){
  const W=600,H=150,t=pts.map(p=>+new Date(p.x+'T12:00')),ys=pts.map(p=>p.y);
  let lo=Math.min(...ys),hi=Math.max(...ys);if(lo===hi){lo-=1;hi+=1;}
  const X=i=>W*(t[i]-t[0])/((t[t.length-1]-t[0])||1),Y=v=>H-6-(H-12)*(v-lo)/(hi-lo);
  el.innerHTML=`<div class="ax"><span>${num(hi)}</span></div><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Followers from ${num(ys[0])} to ${num(ys[ys.length-1])}">
    <line x1="0" x2="${W}" y1="${H}" y2="${H}" stroke="#D9D7CE" vector-effect="non-scaling-stroke"/>
    <polyline fill="none" stroke="#121212" stroke-width="2" vector-effect="non-scaling-stroke" points="${pts.map((p,i)=>X(i).toFixed(1)+','+Y(p.y).toFixed(1)).join(' ')}"/>
    <line class="cross" y1="0" y2="${H}" stroke="#87857E" vector-effect="non-scaling-stroke" style="display:none"/></svg>
    <div class="ax"><span>${dayName(pts[0].x)} (${num(lo)} at the bottom)</span><span>${dayName(pts[pts.length-1].x)}</span></div><div class="tipbox"></div>`;
  const svg=el.querySelector('svg'),tip=el.querySelector('.tipbox'),cross=el.querySelector('.cross');
  svg.addEventListener('pointermove',e=>{
    const r=svg.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*W;
    let k=0;pts.forEach((_,i)=>{if(Math.abs(X(i)-x)<Math.abs(X(k)-x))k=i;});
    cross.style.display='';cross.setAttribute('x1',X(k));cross.setAttribute('x2',X(k));
    tip.style.display='block';tip.textContent=dayName(pts[k].x)+': '+num(pts[k].y);
    tip.style.left=Math.min(r.width-tip.offsetWidth,Math.max(0,X(k)/W*r.width-tip.offsetWidth/2))+16+'px';
  });
  svg.addEventListener('pointerleave',()=>{tip.style.display='none';cross.style.display='none';});
}

/* ---------- connect Claude and Muse ---------- */
const connectorUrl=()=>window.MENDIA_CONFIG.url.replace(/\/$/,'')+'/functions/v1/mendia';
async function openConnect(){
  if(hub.state!=='ready'){if(hub.state==='out')openAuth();return;}
  $('conUrl').textContent=connectorUrl();
  $('conMuse').textContent=`Add a custom connector called Mendia. It is a remote MCP server over streamable HTTP at ${connectorUrl()} and it uses a bearer token in the Authorization header. Ask me for the token in your secure credential prompt, not in this chat. Then call mendia_overview and tell me what you see.`;
  $('conNew').textContent='';$('conNew').style.display='none';
  $('conOverlay').classList.add('on');
  renderKeys();
}
function closeConnect(){$('conOverlay').classList.remove('on');$('conNew').textContent='';}
async function renderKeys(){
  const el=$('conKeys');
  const {data,error}=await supabaseC.from('connector_tokens').select('id,created_at,last_used_at').eq('workspace_id',wsId).order('created_at');
  if(error){el.textContent='Could not load your keys.';return;}
  el.innerHTML=data.map(k=>`<div class="hrow" style="border:1px solid var(--hair);margin-top:8px"><div>Key made ${dayName(k.created_at.slice(0,10))}, ${k.last_used_at?'last used '+ago(k.last_used_at):'not used yet'}</div><button class="btn sm danger" data-id="${k.id}">Turn off</button></div>`).join('');
  el.querySelectorAll('button').forEach(b=>b.addEventListener('click',async()=>{
    if(!confirm('Turn off this key? Muse will stop updating Mendia until you give it a new one.'))return;
    const {error}=await supabaseC.from('connector_tokens').delete().eq('id',b.dataset.id);
    toast(error?'That did not work. Try again.':'Key turned off');renderKeys();
  }));
}
async function newKey(){
  const hex=a=>[...a].map(x=>x.toString(16).padStart(2,'0')).join('');
  const key='mnd_'+hex(crypto.getRandomValues(new Uint8Array(32)));
  const hash=hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))));
  const {error}=await supabaseC.from('connector_tokens').insert({workspace_id:wsId,name:'muse',token_hash:hash});
  if(error){console.error(error);toast('Could not make a key. Try again.');return;}
  $('conNew').style.display='';$('conNew').textContent=key;
  toast('Copy this key now. It is only shown once.');renderKeys();
}

/* ---------- wiring ---------- */
document.querySelectorAll('#hubKind button').forEach(b=>b.addEventListener('click',()=>{hub.kind=b.dataset.k;renderIdeas();}));
document.querySelectorAll('#msgKind button').forEach(b=>b.addEventListener('click',()=>{hub.msgKind=b.dataset.k;renderMessages();}));
document.querySelectorAll('#msgStat button').forEach(b=>b.addEventListener('click',()=>{hub.msgStatus=b.dataset.k;renderMessages();}));
[['ideaAcct','account'],['ideaStatus','status'],['ideaCat','cat']].forEach(([id,k])=>$(id).addEventListener('change',e=>{hub[k]=e.target.value;renderIdeas();}));
$('ideaQ').addEventListener('input',e=>{hub.q=e.target.value;renderIdeas();});
$('insAcct').addEventListener('change',e=>{hub.insAcct=e.target.value;renderInsights();});
$('hubOverlay').addEventListener('click',e=>{if(e.target.id==='hubOverlay')closeIdea();});
$('conOverlay').addEventListener('click',e=>{if(e.target.id==='conOverlay')closeConnect();});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&hub.state==='ready'&&!hub.editing)hubLoad();});
hubRender();
