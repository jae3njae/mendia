/* Home, the sidebar and folders. A folder is just a name shared by posts, ideas and saves. */
const icon=n=>`<svg class="ic" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const plural=(n,w)=>n+' '+w+(n===1?'':'s');

/* ---------- folders ---------- */
const allFolders=()=>[...new Set([...folders,...hub.items.filter(i=>i.status!=='archived').map(i=>i.folder)].filter(Boolean))];
const openIdeas=()=>hub.items.filter(i=>i.kind==='idea'&&!['archived','posted'].includes(i.status));
function folderCount(f){return posts.filter(p=>(p.folder||'')===f).length+hub.items.filter(i=>i.status!=='archived'&&(i.folder||'')===f&&!postOf(i)).length;}
let folderEdit=null;                    // {name} while a name is being typed; name is null for a new folder
function pickFolder(f){activeFolder=activeFolder===f?'all':f;renderInventory();renderIdeas();renderSidebar();}
function editFolder(name){folderEdit={name};renderSidebar();const i=$('folderName');if(i){i.focus();i.select();i.scrollIntoView({block:'nearest'});}}
async function saveFolder(value){
  if(!folderEdit)return;
  const old=folderEdit.name,name=value.trim().slice(0,60);folderEdit=null;
  if(!name||name===old){renderSidebar();return;}
  if(old===null){if(!allFolders().includes(name)){folders.push(name);commit();fb('success');}}
  else{
    folders=[...new Set(folders.map(f=>f===old?name:f))];if(!folders.includes(name))folders.push(name);
    posts.forEach(p=>{if(p.folder===old)p.folder=name;});commit();
    if(activeFolder===old)activeFolder=name;
    if(await refile(old,name))fb('success');
  }
  renderAll();renderIdeas();
}
async function refile(from,to){
  if(hub.state!=='ready'||!hub.items.some(i=>i.folder===from))return true;
  const {error}=await supabaseC.from('hub_items').update({folder:to}).eq('workspace_id',wsId).eq('folder',from);
  if(error){console.error(error);fb('error');toast('Some ideas and saves did not move. Try again.');return false;}
  hub.items.forEach(i=>{if(i.folder===from)i.folder=to;});return true;
}
async function removeFolder(f){
  const n=folderCount(f);
  if(!await ask(`Remove the folder “${f}”?`,n?`The ${plural(n,'item')} inside will move to Unfiled. Nothing is deleted.`:'The folder is empty.','Remove'))return;
  if(!await refile(f,''))return;
  folders=folders.filter(x=>x!==f);posts.forEach(p=>{if(p.folder===f)p.folder=null;});
  if(activeFolder===f)activeFolder='all';
  commit();fb('warning');renderAll();renderIdeas();
}
async function fileInto(data,f){
  const [kind,id]=[data.slice(0,data.indexOf(':')),data.slice(data.indexOf(':')+1)];
  if(kind==='post'){const p=posts.find(x=>x.id===+id);if(!p||(p.folder||'')===f)return;p.folder=f||null;commit();}
  else if(kind==='hub'){const i=hub.items.find(x=>x.id===id);if(!i||(i.folder||'')===f)return;if(!await patchItem(i,{folder:f}))return;}
  else return;
  fb('rigid');toast(f?'Moved to '+f:'Moved to Unfiled');renderAll();renderIdeas();
  document.querySelectorAll('[data-folder]').forEach(e=>{if(e.dataset.folder===f)FB.move(e,'settle');});
}
function dropFolder(el){
  el.addEventListener('dragover',e=>{if(RO)return;e.preventDefault();e.stopPropagation();el.classList.add('dropok');});
  el.addEventListener('dragleave',()=>el.classList.remove('dropok'));
  el.addEventListener('drop',e=>{if(RO)return;e.preventDefault();e.stopPropagation();el.classList.remove('dropok');fileInto(e.dataTransfer.getData('text/plain'),el.dataset.folder);});
}
function renderFolderTiles(){
  const el=$('ftiles');if(!el)return;
  el.innerHTML=activeFolder!=='all'||invFilter!=='all'?'':allFolders().map(f=>{const n=posts.filter(p=>p.folder===f).length;
    return `<button class="ftile" data-folder="${escA(f)}">${icon('folder')}<span><b>${escH(f)}</b><span class="c">${plural(n,'post')}</span></span></button>`;}).join('');
  el.style.display=el.children.length?'':'none';
  el.querySelectorAll('.ftile').forEach(b=>{b.addEventListener('click',()=>pickFolder(b.dataset.folder));dropFolder(b);});
}

/* ---------- sidebar ---------- */
function folderMenu(btn,f){
  closeMenus();
  const m=$('foldMenu'),r=btn.getBoundingClientRect();
  m.innerHTML='<button data-a="r">Rename</button><button class="danger" data-a="d">Remove folder</button>';
  m.style.left=Math.min(r.left,innerWidth-232)+'px';m.style.top=Math.min(r.bottom+4,innerHeight-100)+'px';m.classList.add('on');
  m.querySelector('[data-a=r]').onclick=()=>{m.classList.remove('on');editFolder(f);};
  m.querySelector('[data-a=d]').onclick=()=>{m.classList.remove('on');removeFolder(f);};
}
document.addEventListener('click',e=>{if(!e.target.closest('.more,#foldMenu'))$('foldMenu').classList.remove('on');});
function renderSidebar(){
  const el=$('side'),pg=currentPage;
  const show=['ideas','messaging','insights','inventory'].includes(pg)&&!(pg!=='inventory'&&hub.state!=='ready');
  el.hidden=!show;
  if(!show||(folderEdit&&document.activeElement===$('folderName')))return;
  const acts=[],row=(ic,label,n,on,act)=>`<button class="srow${on?' on':''}" data-i="${acts.push(act)-1}"${on?' aria-current="true"':''}>${icon(ic)}<span class="t">${escH(label)}</span>${n==null?'':`<span class="c">${n}</span>`}</button>`;
  let h='';
  if(pg==='ideas'){
    const k=(v)=>hub.items.filter(i=>i.kind===v&&i.status!=='archived').length;
    const set=kind=>()=>{hub.kind=kind;hub.cat='';hub.rt='';hub.shown=60;hub.status='open';renderIdeas();renderSidebar();};
    h+=row('idea','My ideas',openIdeas().length,hub.kind==='idea',set('idea'))+row('save','Saves',k('save'),hub.kind==='save',set('save'))+row('trend','Trends',can('trends')?k('trend'):null,hub.kind==='trend',set('trend'));
    if(hub.kind==='idea'){
      h+='<h3>Status</h3>'+[['open','All open','posts'],['idea','Idea','dot'],['next','Up next','next'],['filming','Filming','film'],['editing','Editing','edit'],['posted','Posted','done'],['archived','Archived','archive']]
        .map(([v,t,i])=>row(i,t,v==='open'?openIdeas().length:hub.items.filter(x=>x.kind==='idea'&&x.status===v).length,hub.status===v,()=>{hub.status=v;renderIdeas();renderSidebar();})).join('');
    }else if(hub.kind==='save'){
      const saves=hub.items.filter(i=>i.kind==='save'&&i.status!=='archived'),cats=[...new Set(saves.map(i=>i.category).filter(Boolean))].sort();
      if(cats.length)h+=`<h3>${space()&&space().kind==='client'?'From':'Kind of save'}</h3>`+cats.map(c=>row('dot',c,saves.filter(i=>i.category===c).length,hub.cat===c,()=>{hub.cat=hub.cat===c?'':c;renderIdeas();renderSidebar();})).join('');
    }
  }else if(pg==='messaging'){
    const inKind=hub.messages.filter(m=>!hub.msgKind||m.kind===hub.msgKind),inStat=hub.messages.filter(m=>m.status===hub.msgStatus);
    h+=[['new','Needs a reply','inbox'],['sending','Waiting to send','go'],['replied','Replied','done'],['done','No reply needed','archive']].map(([v,t,i])=>row(i,t,inKind.filter(m=>m.status===v).length,!hub.showList&&hub.msgStatus===v,()=>{hub.showList=false;hub.msgStatus=v;renderMessages();renderSidebar();})).join('');
    if(!hub.showList&&hub.messages.some(m=>m.kind==='dm'))h+='<h3>Type</h3>'+[['','Everything','posts'],['dm','DMs','chat'],['comment','Comments','idea']].map(([v,t,i])=>row(v==='comment'?'edit':i,t,inStat.filter(m=>!v||m.kind===v).length,hub.msgKind===v,()=>{hub.msgKind=v;renderMessages();renderSidebar();})).join('');
    h+='<h3>Brief</h3>'+row('user','Email list',hub.subs.filter(s=>s.active).length,hub.showList,()=>{hub.showList=true;renderMessages();renderSidebar();});
  }else if(pg==='insights'){
    h+=[...new Set(hub.insights.map(r=>r.account))].sort().map(a=>row('user',a,null,hub.insAcct===a,()=>{hub.insAcct=a;renderInsights();renderSidebar();})).join('');
  }else{
    h+=[['all','All posts','posts'],['draft','Draft','dot'],['scheduled','Scheduled','half'],['posted','Posted','done']].map(([v,t,i])=>row(i,t,posts.filter(p=>v==='all'||p.status===v).length,invFilter===v,()=>{invFilter=v;if(v==='all')activeFolder='all';renderInventory();renderSidebar();})).join('');
  }
  if(pg==='inventory'||pg==='ideas'){
    const count=f=>pg==='inventory'?posts.filter(p=>(p.folder||'')===f).length:hub.items.filter(i=>i.kind===hub.kind&&(i.folder||'')===f&&(hub.kind==='idea'?!['archived','posted'].includes(i.status):i.status!=='archived')).length;
    const input=v=>`<input id="folderName" maxlength="60" aria-label="Folder name" placeholder="Folder name" value="${escA(v||'')}">`;
    h+='<h3>Folders</h3>'+allFolders().map(f=>folderEdit&&folderEdit.name===f?input(f):`<div class="fwrap"><button class="srow${activeFolder===f?' on':''}" data-folder="${escA(f)}">${icon('folder')}<span class="t">${escH(f)}</span><span class="c">${count(f)}</span></button><button class="more" data-more="${escA(f)}" aria-label="Rename or remove ${escA(f)}">${icon('more')}</button></div>`).join('')
      +`<button class="srow${activeFolder===''?' on':''}" data-folder="">${icon('inbox')}<span class="t">Unfiled</span><span class="c">${count('')}</span></button>`
      +(RO?'':folderEdit&&folderEdit.name===null?input(''):`<button class="srow add" id="folderAdd">${icon('plus')}<span class="t">New folder</span></button>`);
  }
  el.innerHTML=h;
  el.querySelectorAll('[data-i]').forEach(b=>b.addEventListener('click',()=>acts[b.dataset.i]()));
  el.querySelectorAll('[data-folder]').forEach(b=>{b.addEventListener('click',()=>pickFolder(b.dataset.folder));dropFolder(b);});
  el.querySelectorAll('[data-more]').forEach(b=>b.addEventListener('click',()=>folderMenu(b,b.dataset.more)));
  if($('folderAdd'))$('folderAdd').addEventListener('click',()=>editFolder(null));
  const inp=$('folderName');
  if(inp){
    let over=false;const end=v=>{if(over)return;over=true;saveFolder(v);};
    inp.addEventListener('keydown',e=>{e.stopPropagation();if(e.key==='Enter')end(inp.value);if(e.key==='Escape')end('');});
    inp.addEventListener('blur',()=>end(inp.value));
  }
}

/* ---------- home ---------- */
let igPick=0,igShown='';
const cleanHandle=h=>h.trim().replace(/^@+/,'').toLowerCase().replace(/[^a-z0-9._]/g,'').slice(0,30);
function igHandles(){
  const sp=space();if(sp)return sp.instagram||accounts().map(cleanHandle).slice(0,3);
  let v=null;try{v=localStorage.getItem('mendia_ig');}catch(e){}
  return (v!==null?v.split(','):accounts()).map(cleanHandle).filter(Boolean).slice(0,3);
}
function buildHome(){
  const tile=(cls,page,title,body)=>`<section class="tile ${cls}"><div class="hd"><button class="go" data-page="${page}">${title}</button><span class="arrow">${icon('go')}</span></div><div class="tb" style="display:flex;flex-direction:column;gap:10px;flex:1"></div>${body||''}</section>`;
  $('page-home').innerHTML=`<div class="homehead"><h1 id="homeDate"></h1><button class="btn sm" id="homeSpace" aria-label="Switch space" hidden><span></span><span aria-hidden="true">▾</span></button><div class="sp"></div><button class="btn refadd" id="homeRef">${icon('plus')}Add references</button><button class="btn" id="homeIdea">${icon('plus')}New idea</button><button class="btn primary mut" id="homePost">${icon('plus')}New post</button></div>
    <div class="bento">${tile('t-next dark','calendar','Next posts')}${tile('t-insp','ideas:save','Inspiration')}
    <section class="tile t-ig"><div class="hd"><b id="igName">Instagram</b><a class="arrow up" id="igLink" style="pointer-events:auto" target="_blank" rel="noopener noreferrer" aria-label="Open the profile on Instagram">${icon('go')}</a></div><div class="seg up" id="igSeg" style="align-self:flex-start"></div><div class="igbox" id="igBox"></div></section>
    ${tile('t-prog','inventory','Progress')}${tile('t-film','ideas:idea','Film next')}${tile('t-msg','messaging','Messages')}${tile('t-ins','insights','Insights')}${tile('t-fold','inventory','Folders')}</div>`;
  $('page-home').querySelectorAll('.go').forEach(b=>b.addEventListener('click',()=>{
    const [p,k]=b.dataset.page.split(':');if(k){hub.kind=k;hub.status='open';hub.cat='';}
    go(p);if(k)renderIdeas();
  }));
  $('homeSpace').addEventListener('click',e=>{e.stopPropagation();spaceMenu(e.currentTarget);});
  $('homeIdea').addEventListener('click',()=>openIdea());
  $('homeRef').addEventListener('click',openRefs);updateSpaceUI();
  $('homePost').addEventListener('click',()=>openModal({mode:'inventory'}));
}
function renderHome(){
  if(!$('homeDate'))buildHome();
  const now=new Date(),today=fmtKey(now),tb=c=>document.querySelector('#page-home .'+c+' .tb'),ready=hub.state==='ready';
  $('homeDate').textContent=now.toLocaleDateString([],{weekday:innerWidth<=760?'short':'long',month:'long',day:'numeric'});
  const line=(t,right,attr,pic)=>`<button class="up" ${attr}>${pic||''}<span class="t">${escH(t)}</span><span class="muted">${escH(right||'')}</span></button>`;
  const quiet=t=>`<p class="muted">${t}</p>`,none=(ic,t)=>`<div class="tnone" role="img" aria-label="${t}">${icon(ic)}</div>`;
  const off={loading:'Loading.',out:'Log in to see this.',setup:'One database step is left.',ro:'Only the owner can see this.',error:'Could not load. Check your connection.'}[hub.state];

  const up=posts.filter(p=>p.date&&p.date>=today&&p.status!=='posted').sort((a,b)=>a.date<b.date?-1:1);
  const late=posts.filter(p=>p.date&&p.date<today&&p.status==='scheduled').length;
  const days=[...Array(7)].map((_,i)=>{const d=new Date(now.getFullYear(),now.getMonth(),now.getDate()+i);return {d,k:fmtKey(d)};});
  const when=k=>k===today?'Today':k===days[1].k?'Tomorrow':dayName(k);
  tb('t-next').innerHTML=(up.length?`<div class="bigdate">${when(up[0].date)}</div><div class="lines">${up.slice(0,3).map(p=>line(p.title,when(p.date),`data-post="${p.id}"`,p.media&&p.media.length?`<span class="th cover">${coverHTML(p,false)}</span>`:'')).join('')}</div>`
      :'')
    +(late?`<button class="late" id="homeLate" aria-label="${plural(late,'scheduled post')} past ${late===1?'its':'their'} date. Show ${late===1?'it':'them'}.">${late} past ${late===1?'its':'their'} date</button>`:'')
    +`<div class="week${up.length?'':' tall'}"${up.length?'':' role="group" aria-label="Nothing planned this week"'}>${days.map(({d,k})=>{const n=posts.filter(p=>p.date===k).length;return `<div class="${n?'has':''}" aria-label="${escA(dayName(k))}, ${plural(n,'post')}">${d.toLocaleDateString([],{weekday:'narrow'})}<b>${d.getDate()}</b></div>`;}).join('')}</div>`;

  const cnt=k=>posts.filter(p=>p.status===k).length;
  tb('t-prog').innerHTML=progress({posted:cnt('posted'),scheduled:cnt('scheduled'),draft:cnt('draft')});

  const saves=hub.items.filter(i=>i.kind==='save'&&i.status!=='archived');
  tb('t-insp').innerHTML=!ready?quiet(off):saves.length?`<div class="lines">${saves.slice(0,5).map(i=>line(i.title,'',`data-save="${i.id}"`,safeUrl(i.image)?`<span class="th" style="background-image:url('${escA(encodeURI(i.image).replace(/'/g,'%27'))}')"></span>`:'')).join('')}</div>${space()&&space().kind==='client'?`<div class="foot muted">${mixLine(saves)}</div>`:''}`:none('save','Nothing saved yet');

  const rank={editing:0,filming:1,next:2,idea:3};
  const film=openIdeas().filter(i=>!postOf(i)).sort((a,b)=>rank[a.status]-rank[b.status]||(a.film_order??1e9)-(b.film_order??1e9));
  tb('t-film').innerHTML=!ready?quiet(off):film.length?`<div class="lines">${film.slice(0,4).map(i=>line(i.title,['idea','next'].includes(i.status)?'':STATUS_NAME[i.status],`data-idea="${i.id}"`)).join('')}</div>`:none('film','No open ideas yet');

  const wait=hub.messages.filter(m=>m.status==='new'),dm=wait.filter(m=>m.kind==='dm').length;
  tb('t-msg').innerHTML=!ready?quiet(off):!hub.messages.length?(museLate()?quiet(escH(museLate())):none('chat','No messages yet')):`<div class="big">${wait.length}</div><div class="foot muted">${wait.length?'to answer':'waiting'}${museLate()?'<br>'+escH(museLate()):''}</div>`;

  const acct=hub.insAcct||[...new Set(hub.insights.map(r=>r.account))].sort()[0];
  const fol=hub.insights.filter(r=>r.scope==='account'&&r.account===acct&&r.followers!=null).sort((a,b)=>a.captured_on<b.captured_on?-1:1);
  tb('t-ins').innerHTML=!ready?quiet(off):!fol.length?none('chart','No numbers yet'):`<div class="big">${num(fol[fol.length-1].followers)}</div><div class="muted">followers</div>${fol.length>1?spark(fol):''}`;

  const fs=allFolders();
  tb('t-fold').innerHTML=fs.length?`<div class="lines">${fs.slice(0,4).map(f=>line(f,String(folderCount(f)),`data-f="${escA(f)}"`,icon('folder'))).join('')}</div>`:none('folder','No folders yet');

  const on=(a,fn)=>$('page-home').querySelectorAll(`[data-${a}]`).forEach(b=>b.addEventListener('click',()=>fn(b.dataset[a])));
  on('post',id=>openModal({mode:'edit',postId:+id}));on('idea',id=>openIdea(id));
  on('save',id=>{hub.kind='save';hub.cat='';go('ideas');renderIdeas();const r=document.querySelector(`.hrow[data-id="${id}"]`);if(r){r.scrollIntoView({block:'center'});FB.move(r,'settle');}});
  if($('homeLate'))$('homeLate').addEventListener('click',()=>{go('inventory');activeFolder='all';invFilter='scheduled';renderInventory();renderSidebar();});
  on('f',f=>{go('inventory');activeFolder='all';pickFolder(f);});
  renderIg();
}
/* The mix a client wants, such as "How-to 12, Interview 4". */
function mixLine(list){const m=mix(list).filter(([k])=>k!=='-').slice(0,3);return m.length?m.map(([k,v])=>escH(k)+' '+v.length).join(', '):plural(list.length,'save');}
function spark(rows){
  const y=rows.map(r=>r.followers),lo=Math.min(...y),hi=Math.max(...y);
  return `<svg class="spark foot" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" points="${y.map((v,i)=>(100*i/(y.length-1)).toFixed(1)+','+(37-34*(v-lo)/((hi-lo)||1)).toFixed(1)).join(' ')}"/></svg>`;
}
const igFrame=h=>`<div class="wait">If the profile doesn't appear here, make sure the account is public.</div><iframe src="https://www.instagram.com/${h}/embed/" title="Instagram profile of ${h}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>`;
/* Instagram's own profile embed: public accounts only. It is loaded once, not on every redraw. */
function renderIg(){
  const hs=igHandles(),h=hs[igPick]||hs[0],key=hs.join()+'|'+h;
  if(key===igShown||currentPage!=='home')return;
  igShown=key;
  $('igName').textContent=h&&hs.length<2?'@'+h:'Instagram';
  $('igLink').style.display=h?'':'none';if(h)$('igLink').href='https://www.instagram.com/'+h+'/';
  $('igSeg').style.display=hs.length>1?'':'none';
  $('igSeg').innerHTML=hs.map((x,i)=>`<button class="${x===h?'on':''}" data-i="${i}">${escH(x)}</button>`).join('');
  $('igSeg').querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>{igPick=+b.dataset.i;renderIg();}));
  $('igBox').innerHTML=h?igFrame(h)
    :'<div class="wait" style="z-index:1"><p style="margin-bottom:12px">Show your public profile here.</p><button class="btn" onclick="openSettings()">Add your account</button></div>';
}

/* ---------- scheduling an idea by dragging ---------- */
async function planIdea(id,key){
  const i=hub.items.find(x=>x.id===id);if(!i||i.planned_date===key)return;
  if(await patchItem(i,{planned_date:key}))snapped(key,i.title);
}
function snapped(key,title){
  fb('rigid');
  const cell=document.querySelector(`.day[data-date="${key}"]`);if(!cell)return;
  FB.move([...cell.querySelectorAll('.chip')].find(c=>c.querySelector('.t').textContent===title),'settle');
}

/* ---------- settings ---------- */
/* Ready-made themes, or three colors of your own. theme.js works out the rest. */
const SLOTS=['Menu and buttons','Page','Cards'],SWATCH=[['Midnight','#22282C'],['Dust','#E0E6EA'],['Snow','#FFFFFF'],['Earth','#E9E7E1']];
function themed(quiet){
  document.querySelector('meta[name=theme-color]').content=getComputedStyle(document.documentElement).getPropertyValue('--shell').trim();
  document.querySelectorAll('[data-theme-pick]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.themePick===Theme.name()));
  drawSlots();if(!quiet)fb('selection');
}
function setTheme(t,quiet){Theme.pick(t);themed(quiet);}
function drawSlots(){
  const ready=['classic','soft','navy'].includes(Theme.name()),c=Theme.colors().map(x=>x.toUpperCase());
  if(!$('slots').children.length){
    $('slots').innerHTML='<h3>Or pick your own three</h3>'+SLOTS.map((t,i)=>`<div class="slot" role="group" aria-label="${t}"><span>${t}</span>${SWATCH.map(([n,h])=>`<button data-fb="off" data-s="${i}" data-h="${h}" style="background:${h}" title="${n}" aria-label="${n}"></button>`).join('')}<label title="Any color"><input type="color" data-s="${i}" aria-label="${t}, any color"></label></div>`).join('');
    const use=(i,h,quiet)=>{const c=Theme.name()==='own'?Theme.colors():[...Theme.BASE];c[i]=h.toUpperCase();Theme.own(c);themed(quiet);};
    $('slots').querySelectorAll('button').forEach(b=>b.addEventListener('click',()=>use(+b.dataset.s,b.dataset.h)));
    $('slots').querySelectorAll('input').forEach(b=>{b.addEventListener('input',()=>use(+b.dataset.s,b.value,true));b.addEventListener('change',()=>fb('selection'));});
  }
  const now=Theme.name()==='own'?c:Theme.BASE;
  $('slots').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',!ready&&now[b.dataset.s]===b.dataset.h));
  $('slots').querySelectorAll('input').forEach(b=>{const h=now[b.dataset.s],own=!ready&&!SWATCH.some(s=>s[1]===h);if(document.activeElement!==b)b.value=h.toLowerCase();b.parentNode.className=own?'on':'any';b.parentNode.style.background=own?h:'';});
}
document.querySelectorAll('[data-theme-pick]').forEach(b=>b.addEventListener('click',()=>setTheme(b.dataset.themePick)));
themed(true);
function drawSettings(){
  for(const k of ['touch','sound'])$('sw-'+k).setAttribute('aria-checked',FB.on[k]);
  $('sw-touch').disabled=!FB.canTouch;
  $('d-touch').textContent=FB.canTouch?'':'This device doesn\'t let websites use touch feedback';
}
function openSettings(){drawSettings();$('igInput').disabled=RO;$('igInput').value=igHandles().map(h=>'@'+h).join(', ');$('setOverlay').classList.add('on');}
function closeSettings(){
  if(!$('setOverlay').classList.contains('on'))return;
  $('setOverlay').classList.remove('on');
  const hs=$('igInput').value.split(',').map(cleanHandle).filter(Boolean);
  if(hs.join()!==igHandles().join()){
    igPick=0;
    if(space())saveSpace({instagram:hs.slice(0,3)}).then(ok=>{if(!ok){fb('error');toast('Your Instagram accounts did not save. Try again.');}renderHome();});
    else try{localStorage.setItem('mendia_ig',hs.join());}catch(e){}
  }
  renderHome();
}
$('setOverlay').addEventListener('click',e=>{if(e.target.id==='setOverlay')closeSettings();});
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape')return;
  if($('spaceOverlay').classList.contains('on'))closePanel();
  else if($('setOverlay').classList.contains('on'))closeSettings();
  else if($('hubOverlay').classList.contains('on'))closeIdea();
  else if($('conOverlay').classList.contains('on'))closeConnect();
});
