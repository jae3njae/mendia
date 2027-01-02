/* Login, client spaces and onboarding.
 * A space is one workspace. Yours holds your own accounts; each client gets a separate one, so nothing mixes.
 * A client can be invited into their own space only. The database enforces that (schema-v4.sql); this file is just the screens. */
let pendingInvite=null,inviteName='',gateMode='in',recovering=false,localOnly=false,spaceReq=0;
try{pendingInvite=new URLSearchParams(location.search).get('invite');}catch(e){}
const space=()=>wsList.find(w=>w.id===wsId)||null;
const isClient=()=>wsRole==='client';
const minPass=8;

/* ---------- the login screen ---------- */
function gate(html){$('gateBody').innerHTML=html;$('gate').classList.add('on');}
function closeGate(){$('gate').classList.remove('on');$('gateBody').innerHTML='';}
const gateMsg=(t,ok)=>{const m=$('gMsg');if(!m)return;m.textContent=t;m.className='gmsg'+(ok?' ok':'');if(!ok&&t){fb('error');FB.move(document.querySelector('.gcard'),'nudge');}};
function authError(e){
  const c=e.code||'',m=e.message||'';
  if(c==='invalid_credentials'||/invalid login/i.test(m))return 'That email and password don\'t match. Try again, or reset your password.';
  if(c==='user_already_exists'||/already registered/i.test(m))return 'You already have an account with this email. Log in instead.';
  if(c==='email_not_confirmed'||/not confirmed/i.test(m))return 'Confirm your email first. Check your inbox for the link.';
  if(c==='weak_password'||/password should/i.test(m))return 'Choose a longer or less common password.';
  if(/rate limit|too many/i.test(m)||e.status===429)return 'Too many tries. Wait a few minutes and try again.';
  if(c==='same_password')return 'Choose a password you haven\'t used here before.';
  if(c==='email_address_not_authorized')return 'Enfolio can\'t email that address yet. Ask the person who invited you for help.';
  return /fetch|network/i.test(m)?'Could not reach Enfolio. Check your connection.':'That did not work. Try again.';
}
function openAuth(mode){
  if(!supabaseC){toast('Saving is not set up. Add your Supabase details to config.js.');return;}
  gateMode=mode||(pendingInvite?'up':gateMode);
  const up=gateMode==='up',inv=pendingInvite&&inviteName;
  const email=$('gEmail')?$('gEmail').value:'';
  gate(`${inv?`<p class="ginv">You're invited to <b>${escH(inviteName)}</b></p>`:''}
    <h1 id="gateTitle">${up?'Create your account':'Log in to Enfolio'}</h1>
    ${inv?'<p class="muted">See what is planned for your Instagram and share what you like.</p>':''}
    <form id="gForm" novalidate>
      <div class="field"><label class="lab" for="gEmail">Email</label><input id="gEmail" type="email" autocomplete="email" value="${escA(email)}"></div>
      <div class="field"><label class="lab" for="gPass">Password</label><div class="pw"><input id="gPass" type="password" autocomplete="${up?'new-password':'current-password'}"><button type="button" id="gShow" aria-pressed="false">Show</button></div>${up?`<span class="muted">At least ${minPass} characters</span>`:''}</div>
      <div class="gmsg" id="gMsg" role="alert"></div>
      <button class="btn primary wide" id="gGo">${up?'Create account':'Log in'}</button>${up?'<p class="muted agree">By creating an account, you agree to the <a href="terms.html" target="_blank" rel="noopener">terms</a> and <a href="privacy.html" target="_blank" rel="noopener">privacy policy</a>.</p>':''}
    </form>
    <div class="glinks"><button id="gSwap">${up?'I already have an account':'Create an account'}</button>${up?'':'<button id="gForgot">Forgot password?</button>'}${inv?'':'<button id="gTry">Look around first</button>'}</div>`);
  $('gShow').addEventListener('click',()=>{const p=$('gPass'),s=p.type==='password';p.type=s?'text':'password';$('gShow').textContent=s?'Hide':'Show';$('gShow').setAttribute('aria-pressed',s);});
  $('gSwap').addEventListener('click',()=>openAuth(up?'in':'up'));
  if($('gForgot'))$('gForgot').addEventListener('click',()=>openReset($('gEmail').value));
  if($('gTry'))$('gTry').addEventListener('click',()=>{localOnly=true;closeGate();drawLocal();});
  $('gForm').addEventListener('submit',doAuth);
  (email?$('gPass'):$('gEmail')).focus();
}
async function doAuth(e){
  e.preventDefault();
  const email=$('gEmail').value.trim(),password=$('gPass').value,up=gateMode==='up';
  if(!isEmail(email)){gateMsg('Check your email address.');$('gEmail').focus();return;}
  if(up&&password.length<minPass){gateMsg(`Use at least ${minPass} characters for your password.`);$('gPass').focus();return;}
  if(!password){gateMsg('Enter your password.');$('gPass').focus();return;}
  const b=$('gGo');b.disabled=true;gateMsg('');
  try{
    const {data,error}=up?await supabaseC.auth.signUp({email,password,options:{data:{terms:TERMS},emailRedirectTo:homeUrl()+(pendingInvite?'?invite='+encodeURIComponent(pendingInvite):'')}}):await supabaseC.auth.signInWithPassword({email,password});
    if(error)throw error;
    if(up&&!data.session){gateMode='in';openAuth('in');$('gEmail').value=email;gateMsg('Almost done. Open the link we emailed you, then log in.',true);return;}
    fb('success');               // onAuthStateChange takes it from here
  }catch(err){b.disabled=false;gateMsg(authError(err));}
}
const TERMS='2027-01-02';         // the date on terms.html, saved with each new account
const homeUrl=()=>location.origin+location.pathname;
function openReset(email){
  gate(`<h1 id="gateTitle">Reset your password</h1><p class="muted">We'll email you a link to choose a new one.</p>
    <form id="gForm" novalidate><div class="field"><label class="lab" for="gEmail">Email</label><input id="gEmail" type="email" autocomplete="email" value="${escA(email||'')}"></div>
    <div class="gmsg" id="gMsg" role="alert"></div><button class="btn primary wide" id="gGo">Email me a link</button></form><div class="glinks"><button id="gBack">Back to log in</button></div>`);
  $('gBack').addEventListener('click',()=>openAuth('in'));
  $('gForm').addEventListener('submit',async e=>{
    e.preventDefault();const em=$('gEmail').value.trim();
    if(!isEmail(em)){gateMsg('Check your email address.');return;}
    $('gGo').disabled=true;
    const {error}=await supabaseC.auth.resetPasswordForEmail(em,{redirectTo:homeUrl()});
    if(error){$('gGo').disabled=false;gateMsg(authError(error));}
    else gateMsg('If that email has an account, a link is on its way.',true);
  });
  $('gEmail').focus();
}
function openNewPass(){
  gate(`<h1 id="gateTitle">Choose a new password</h1><form id="gForm" novalidate><div class="field"><label class="lab" for="gPass">New password</label><input id="gPass" type="password" autocomplete="new-password"><span class="muted">At least ${minPass} characters</span></div>
    <div class="gmsg" id="gMsg" role="alert"></div><button class="btn primary wide" id="gGo">Save password</button></form>`);
  $('gForm').addEventListener('submit',async e=>{
    e.preventDefault();const password=$('gPass').value;
    if(password.length<minPass){gateMsg(`Use at least ${minPass} characters.`);return;}
    $('gGo').disabled=true;
    const {error}=await supabaseC.auth.updateUser({password});
    if(error){$('gGo').disabled=false;gateMsg(authError(error));return;}
    recovering=false;fb('success');toast('Password changed');closeGate();afterLogin();
  });
  $('gPass').focus();
}
function drawLocal(){$('localBar').hidden=!localOnly||!!authUser;}

/* ---------- starting up, logging in and out ---------- */
async function initCloud(){
  const cfg=window.MENDIA_CONFIG||{};
  if(!cfg.url||!cfg.anonKey||String(cfg.url).includes('YOUR-PROJECT')){setSync('LOCAL MODE');updateAuthUI();closeGate();return;}
  try{
    const m=await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
    supabaseC=m.createClient(cfg.url,cfg.anonKey);
    if(pendingInvite){
      const {data,error}=await supabaseC.rpc('peek_invite',{token:pendingInvite});
      if(!error)inviteName=data||'';
    }
    // Supabase asks that its own calls never run inside this callback, so the work starts just after it.
    supabaseC.auth.onAuthStateChange((ev,session)=>setTimeout(()=>onAuth(ev,session&&session.user||null),0));
  }catch(e){console.error(e);setSync('CLOUD UNAVAILABLE');updateAuthUI();gate('<h1>Could not reach Enfolio</h1><p class="muted">Check your connection, then try again.</p><button class="btn primary wide" onclick="location.reload()">Try again</button>');}
}
function onAuth(ev,u){
  const before=authUser&&authUser.id;
  authUser=u;updateAuthUI();
  if(ev==='PASSWORD_RECOVERY'){recovering=true;openNewPass();return;}
  if(u){if(u.id!==before&&!recovering){if(before)clearSpace();afterLogin();}return;}
  if(before)clearSpace();          // a shared computer must not show, or copy, the last person's work
  wsList=[];over=null;$('page-clients').innerHTML='';updateSpaceUI();setSync('NOT SIGNED IN');hubLoad();
  if(!localOnly||before){localOnly=false;openAuth();}
  drawLocal();
}
function clearSpace(){
  clearTimeout(saveTimer);saveTimer=null;spaceReq++;
  wsId=null;base=null;wsRole='owner';RO=false;posts=[];folders=[];nodes=[];edges=[];hist=[snapshot()];hi=0;updateHistBtns();
  for(const k in replyText)delete replyText[k];
  Object.assign(hub,{items:[],insights:[],messages:[],subs:[],syncs:[],showList:false,account:'',insAcct:'',cat:'',rt:'',shown:60,sources:[],q:'',editing:null,state:'loading'});
  $('ideaQ').value='';activeFolder='all';
  document.querySelectorAll('.overlay.on').forEach(o=>o.classList.remove('on'));
  document.body.classList.remove('ro','client');
  hubRender();renderAll();
}
async function flushSave(){if(saving)await saving;if(saveTimer&&wsId&&!RO){clearTimeout(saveTimer);saveTimer=null;return await saveWorkspace();}return true;}
async function afterLogin(){
  drawLocal();setSync('LOADING…');
  let joined=null;
  if(pendingInvite){
    // Someone already logged in may have opened a link meant for another account, so ask first.
    if($('gate').classList.contains('on')&&$('gForm'))joined=await acceptInvite();
    else{openJoin();return;}
  }else if(pendingJoin){
    const {data,error}=await supabaseC.rpc('join_workspace',{token:pendingJoin});
    if(error)console.error(error);else joined=data;
    pendingJoin=null;cleanUrl();
  }
  await enter(joined);
}
const cleanUrl=()=>{try{history.replaceState({},'',location.pathname+location.hash);}catch(e){}};
async function acceptInvite(){
  const {data,error}=await supabaseC.rpc('accept_invite',{token:pendingInvite});
  pendingInvite=null;inviteName='';cleanUrl();
  if(error||!data){if(error)console.error(error);fb('error');toast('That invite has expired or was already used. Ask for a new link.');return null;}
  return data;
}
function openJoin(){
  if(!inviteName){pendingInvite=null;cleanUrl();fb('error');toast('That invite has expired or was already used. Ask for a new link.');enter();return;}
  gate(`<h1 id="gateTitle">Join ${escH(inviteName)}?</h1><p class="muted">You're logged in as ${escH(authUser.email)}.</p><button class="btn primary wide" id="gJoin">Join as ${escH(authUser.email)}</button><div class="glinks"><button id="gOther">Use another account</button><button id="gSkip">Not now</button></div>`);
  $('gJoin').addEventListener('click',async()=>{$('gJoin').disabled=true;enter(await acceptInvite());});
  $('gOther').addEventListener('click',()=>supabaseC.auth.signOut());
  $('gSkip').addEventListener('click',()=>{pendingInvite=null;inviteName='';cleanUrl();enter();});
}
async function enter(want){
  if(!await refreshWsList()){setSync('SYNC ERROR');gate('<h1>Could not load your account</h1><p class="muted">Nothing was changed. Try again in a moment.</p><button class="btn primary wide" onclick="location.reload()">Try again</button>');return;}
  let last=null;try{last=localStorage.getItem('mendia_space');}catch(e){}
  const has=id=>id&&wsList.some(w=>w.id===id)?id:null;
  let id=has(want)||has(last)||(wsList.find(w=>w.role==='owner'&&w.kind==='own')||wsList[0]||{}).id;
  if(!id){id=await createSpace('My space','own');if(!id){setSync('SYNC ERROR');fb('error');toast('Could not set up your space. Reload to try again.');return;}}
  // With clients, start from the overview. A link to one space goes straight there.
  const top=!has(want)&&hasClients()&&currentPage==='home';
  if(!await selectWorkspace(id))return;
  if(!space().onboarded)openSetup();else if(top)go('clients');
}
let canDelete=false,canManage=false;               // only managers can add clients; the database checks this too
async function refreshWsList(){
  const {data,error}=await supabaseC.rpc('my_spaces');
  if(error){console.error(error);return false;}
  wsList=data;
  const m=await supabaseC.rpc('can_manage');
  const old=m.error&&m.error.code==='PGRST202';   // schema-v6.sql has not been run yet
  canManage=!!old||m.data===true;canDelete=!old;$('delRow').hidden=!(authUser&&canDelete);
  return true;
}
async function createSpace(name,kind){
  // Work made while looking around is kept in a brand new account's own space, never in a client's.
  const data=kind==='own'&&localOnly?snapshot():{posts:[],nodes:[],edges:[],folders:[]};
  const {data:row,error}=await supabaseC.from('workspaces').insert({owner:authUser.id,name,kind,data,contact_email:authUser.email}).select('id').single();
  if(error){console.error(error);return null;}
  localOnly=false;await refreshWsList();return row.id;
}
async function selectWorkspace(id){
  if(!wsList.some(w=>w.id===id))return false;
  if(wsId&&wsId!==id&&!await flushSave()){fb('error'),toast('Your last change has not saved yet. Try again in a moment.');return false;}
  const keep=currentPage;
  clearSpace();const req=spaceReq;setSync('LOADING…');
  const {data,error}=await supabaseC.rpc('load_space',{ws:id});
  if(req!==spaceReq)return false;
  if(error||!data){console.error(error);setSync('SYNC ERROR');gate('<h1>Could not open this space</h1><p class="muted">Nothing was changed. Try again in a moment.</p><button class="btn primary wide" onclick="location.reload()">Try again</button>');return false;}
  wsId=id;wsRole=space().role;RO=!['owner','client'].includes(wsRole);
  document.body.classList.toggle('ro',RO);document.body.classList.toggle('client',isClient());
  ({posts,folders,nodes,edges}=asSpace(data));base=snapshot();
  hist=[snapshot()];hi=0;updateHistBtns();
  try{localStorage.setItem('mendia_space',id);}catch(e){}
  closeGate();updateSpaceUI();updateAuthUI();
  if(isClient()){hub.kind='save';if(['messaging','canvas','clients'].includes(keep))go('home');}
  renderAll();setSync(RO&&!isClient()?'VIEWING':'SYNCED');
  await hubLoad();
  return true;
}
function updateAuthUI(){
  $('authBtn').textContent=authUser?'Log out':'Log in';
  $('delRow').hidden=!(authUser&&canDelete);
  $('setWho').textContent=authUser?authUser.email:'Not logged in, so nothing is saved';
}
$('authBtn').addEventListener('click',async()=>{
  closeSettings();
  if(!(supabaseC&&authUser)){openAuth('in');return;}
  if(!await flushSave()&&!confirm('Your last change has not saved. Log out anyway?'))return;
  await supabaseC.auth.signOut({scope:'local'});
});

/* ---------- switching spaces ---------- */
const initial=n=>([...String(n||'E').trim()][0]||'E').toUpperCase();
const hasClients=()=>wsList.some(w=>w.role==='owner'&&w.kind==='client');
function updateSpaceUI(){
  $('tabClients').hidden=!hasClients();if(!hasClients()&&currentPage==='clients')go('home');
  const s=space(),b=$('spaceBtn');
  b.textContent=s&&wsList.length>1?initial(s.name):'E';
  b.setAttribute('aria-label',s?'Space: '+s.name+'. Switch space':'Enfolio');
  b.disabled=!s;
  const h=$('homeSpace');if(h){h.hidden=!s||(isClient()&&wsList.length<2);h.firstElementChild.textContent=s?s.name:'';}
  const own=s&&s.role==='owner';
  $('spaceRow').hidden=!own;$('setAdd').hidden=!canManage;$('inviteRow').hidden=!(own&&s.kind==='client');$('shareRow').style.display=own&&s.kind==='own'?'':'none';
  document.querySelector('#page-ideas .btn.primary').classList.toggle('hubonly',true);
  if(own)$('spaceName').textContent=s.name+(s.kind==='client'?', client space':'');
}
function spaceMenu(btn){
  const m=$('wsMenu');if(m.classList.contains('on')){m.classList.remove('on');return;}
  const row=w=>`<button data-id="${w.id}"${w.id===wsId?' aria-current="true"':''}><span class="sinit">${escH(initial(w.name))}</span><span class="t">${escH(w.name)}</span>${w.id===wsId?'<span class="r">Open</span>':w.role==='owner'?'':'<span class="r">Shared</span>'}</button>`;
  const canAdd=canManage;
  m.innerHTML=(hasClients()?`<button data-over>${icon('user')}<span class="t">All clients</span></button>`:'')+wsList.map(row).join('')+(canAdd?`<button data-add>${icon('plus')}<span class="t">Add a client</span></button>`:'');
  m.querySelectorAll('[data-id]').forEach(b=>b.addEventListener('click',async()=>{m.classList.remove('on');openSpaceHome(b.dataset.id);}));
  if(canAdd)m.querySelector('[data-add]').addEventListener('click',()=>{m.classList.remove('on');openAddClient();});
  if(m.querySelector('[data-over]'))m.querySelector('[data-over]').addEventListener('click',()=>{m.classList.remove('on');go('clients');});
  m.classList.add('on');
  const r=btn.getBoundingClientRect();
  m.style.left=Math.max(8,Math.min(innerWidth-m.offsetWidth-8,r.left))+'px';
  m.style.top=Math.max(8,Math.min(innerHeight-m.offsetHeight-8,r.bottom+6))+'px';
}
$('spaceBtn').addEventListener('click',e=>{e.stopPropagation();spaceMenu(e.currentTarget);});
document.addEventListener('click',e=>{if(!$('wsMenu').contains(e.target))$('wsMenu').classList.remove('on');});

/* ---------- overview of every client ---------- */
let over=null,overReq=0;
async function openSpaceHome(id,then){
  if(id!==wsId&&!await selectWorkspace(id))return;
  go('home');if(!space().onboarded)openSetup();else if(then)then();
}
async function loadOverview(){
  if(!supabaseC||!authUser)return;
  renderOverview();const req=++overReq,who=authUser&&authUser.id;
  if(!await flushSave())fb('error'),toast('Your last change has not saved yet.');
  const {data,error}=await supabaseC.rpc('spaces_overview',{today:fmtKey(new Date())});
  if(req!==overReq||!authUser||authUser.id!==who)return;
  if(error){console.error(error);if(!over){$('page-clients').innerHTML='<div class="hub-empty"><b>Could not load your clients</b><p>Check your connection.</p><button class="btn" onclick="loadOverview()">Try again</button></div>';}else toast('Could not refresh your clients.');return;}
  over=data;renderOverview();
}
function renderOverview(){
  const el=$('page-clients');if(!over){el.innerHTML='<p class="muted">Loading.</p>';return;}
  const today=fmtKey(new Date()),t=new Date(),tom=fmtKey(new Date(t.getFullYear(),t.getMonth(),t.getDate()+1)),when=k=>k===today?'Today':k===tom?'Tomorrow':dayName(k);
  const rows=over.map(o=>({...o,s:wsList.find(w=>w.id===o.id)})).filter(o=>o.s);
  const card=o=>{const all=o.draft+o.scheduled+o.posted,n=(o.next||[])[0],notes=[];
    if(o.late)notes.push(`<span class="flag">${plural(o.late,'post')} past ${o.late===1?'its':'their'} date</span>`);
    if(o.messages)notes.push(`<span class="flag">${plural(o.messages,'message')} to answer</span>`);
    if(o.edited)notes.push(`<span>Client edited “${escH(o.edited.title)}” ${ago(o.edited.at)}</span>`);
    if(o.s.kind==='client'&&!o.people)notes.push('<span>Client has not joined yet</span>');
    return `<button class="tile ccard" data-id="${o.id}"><span class="chead"><span class="sinit">${escH(initial(o.s.name))}</span><span class="t"><b>${escH(o.s.name)}</b><span class="muted">${o.s.kind==='own'?'Your space':escH((o.s.instagram||[]).map(h=>'@'+h).join(', ')||'No Instagram yet')}</span></span>${o.followers?`<span class="fol"><b>${num(o.followers.n)}</b><span class="muted">followers</span></span>`:''}</span>
      <span class="cnext">${n?`<b>${when(n.date)}</b> ${escH(n.title)}`:'Nothing planned in the next two weeks'}</span>${progress(o,all)}<span class="cnotes muted">${notes.join('')}</span></button>`;};
  const soon=rows.flatMap(o=>(o.next||[]).map(p=>({...p,o}))).sort((a,b)=>a.date<b.date?-1:1).slice(0,12);
  el.innerHTML=`<div class="homehead"><h1>Clients</h1><div class="sp"></div><button class="btn primary" id="ovAdd">${icon('plus')}Add a client</button></div><div class="over"><div class="cgrid">${rows.map(card).join('')}</div>
    <section class="tile csoon"><div class="hd"><b>Coming up</b></div>${soon.length?`<div class="lines">${soon.map((p,i)=>`<button data-soon="${i}"><span class="t">${escH(p.title)}<span class="muted">${escH(p.o.s.name)}</span></span><span class="muted">${when(p.date)}</span></button>`).join('')}</div>`:'<p class="muted">Nothing scheduled in the next two weeks.</p>'}</section></div>`;
  $('ovAdd').addEventListener('click',openAddClient);
  el.querySelectorAll('[data-id]').forEach(b=>b.addEventListener('click',()=>openSpaceHome(b.dataset.id)));
  el.querySelectorAll('[data-soon]').forEach(b=>b.addEventListener('click',()=>{const p=soon[b.dataset.soon];openSpaceHome(p.o.id,()=>{if(posts.some(x=>x.id===p.id))openModal({mode:'edit',postId:p.id});});}));
}
const progress=(o,all=o.draft+o.scheduled+o.posted)=>`<span class="prog"><span class="pbar" aria-hidden="true">${['posted','scheduled','draft'].map(k=>o[k]?`<i class="${k}" style="flex:${o[k]}"></i>`:'').join('')}</span><span class="pkey">${all?[['posted','Posted'],['scheduled','Scheduled'],['draft','In progress']].map(([k,t])=>`<span><i class="${k}"></i>${t} <b>${o[k]}</b></span>`).join(''):'<span>No posts yet</span>'}</span></span>`;

/* ---------- client spaces ---------- */
function panel(title,html){$('spaceBody').innerHTML=`<h2 id="spaceTitle" style="margin-bottom:6px">${escH(title)}</h2>${html}`;$('spaceOverlay').classList.add('on');}
function closePanel(){$('spaceOverlay').classList.remove('on');$('spaceBody').innerHTML='';}
$('spaceOverlay').addEventListener('click',e=>{if(e.target.id==='spaceOverlay')closePanel();});
function openAddClient(){
  if(!canManage)return;
  panel('Add a client',`<p class="muted" style="margin-bottom:14px">They get a separate space. Their posts, messages and email list never mix with yours or another client's.</p>
    <form id="acForm"><div class="field"><label class="lab" for="acName">Client or brand name</label><input id="acName" maxlength="60" autocomplete="off"></div><div class="mact"><div class="sp"></div><button class="btn" type="button" onclick="closePanel()">Cancel</button><button class="btn primary" id="acGo">Create space</button></div></form>`);
  $('acName').focus();
  $('acForm').addEventListener('submit',async e=>{
    e.preventDefault();const n=$('acName').value.trim();
    if(!n){fb('error');FB.move($('acName'),'nudge');return;}
    $('acGo').disabled=true;
    if(!await flushSave()){$('acGo').disabled=false;fb('error'),toast('Your last change has not saved yet. Try again in a moment.');return;}
    const id=await createSpace(n,'client');
    if(!id){$('acGo').disabled=false;fb('error');toast('That did not save. Try again.');return;}
    closePanel();fb('success');if(await selectWorkspace(id))openSetup();
  });
}
async function saveSpace(change){
  const s=space();if(!s)return false;
  if(isClient()){
    const {error}=await supabaseC.rpc('client_setup',{ws:s.id,handles:change.instagram||null,done:!!change.onboarded});
    if(error){console.error(error);return false;}
  }else if(s.role==='owner'){
    const {data,error}=await supabaseC.from('workspaces').update(change).eq('id',s.id).select('id');
    if(error||!data.length){console.error(error);return false;}
  }else return false;
  Object.assign(s,change);updateSpaceUI();return true;
}
function openSpace(){
  const s=space();if(!s||s.role!=='owner')return;closeSettings();
  panel('This space',`<form id="rnForm"><div class="field"><label class="lab" for="rnName">Name</label><input id="rnName" maxlength="60" value="${escA(s.name)}"></div><div class="mact">${s.kind==='client'?'<button class="btn danger" type="button" id="rnDel">Delete space</button>':''}<div class="sp"></div><button class="btn" type="button" onclick="closePanel()">Cancel</button><button class="btn primary">Save</button></div></form>`);
  $('rnForm').addEventListener('submit',async e=>{e.preventDefault();const n=$('rnName').value.trim();if(!n)return;if(await saveSpace({name:n})){fb('success');closePanel();}else{fb('error');toast('That did not save. Try again.');}});
  if($('rnDel'))$('rnDel').addEventListener('click',()=>{
    panel('Delete '+s.name+'?',`<p style="margin-bottom:12px">This deletes its posts, references, messages, insights and email list for everyone. It can't be undone.</p><form id="dlForm"><div class="field"><label class="lab" for="dlName">Type ${escH(s.name)} to confirm</label><input id="dlName" autocomplete="off"></div><div class="mact"><div class="sp"></div><button class="btn" type="button" onclick="closePanel()">Keep it</button><button class="btn danger">Delete space</button></div></form>`);
    $('dlForm').addEventListener('submit',async e=>{
      e.preventDefault();if($('dlName').value.trim()!==s.name){fb('error');FB.move($('dlName'),'nudge');return;}
      clearTimeout(saveTimer);saveTimer=null;
      const {error}=await supabaseC.from('workspaces').delete().eq('id',s.id).eq('kind','client');
      if(error){console.error(error);fb('error');toast('That did not work. Try again.');return;}
      fb('warning');clearSpace();closePanel();enter();
    });
  });
}
function openDeleteAccount(){
  if(!authUser)return;closeSettings();
  const clients=wsList.filter(w=>w.role==='owner'&&w.kind==='client'),mine=wsList.filter(w=>w.role==='owner'),shared=wsList.filter(w=>w.role!=='owner');
  if(clients.length){panel('Delete your account',`<p>You still have ${clients.length===1?'a client space':clients.length+' client spaces'}: ${clients.map(w=>'<b>'+escH(w.name)+'</b>').join(', ')}. Delete ${clients.length===1?'it':'them'} first, so a client's work is never lost by accident.</p><p class="muted" style="margin-top:8px">Open the space, then choose Settings, Space, Edit.</p><div class="mact"><div class="sp"></div><button class="btn primary" onclick="closePanel()">OK</button></div>`);return;}
  panel('Delete your account?',`<ul class="dlist">${mine.length?'<li>Your posts, ideas, references, messages, insights, email list and uploads are deleted.</li>':''}${shared.length?`<li>You lose access to ${shared.map(w=>'<b>'+escH(w.name)+'</b>').join(', ')}, and the references you added are deleted.</li><li>Posts there stay with the person who manages your account.</li>`:''}<li>This can't be undone.</li></ul>
    <form id="daForm"><div class="field"><label class="lab" for="daPass">Enter your password to confirm</label><input id="daPass" type="password" autocomplete="current-password"></div><div class="gmsg" id="daMsg" role="alert"></div><div class="mact"><div class="sp"></div><button class="btn" type="button" id="daKeep" onclick="closePanel()">Keep account</button><button class="btn danger" id="daGo">Delete account</button></div></form>`);
  const bad=t=>{$('daMsg').textContent=t;fb('error');FB.move($('daPass'),'nudge');};
  $('daForm').addEventListener('submit',async e=>{
    e.preventDefault();const password=$('daPass').value;if(!password){bad('Enter your password.');return;}
    $('daGo').disabled=$('daKeep').disabled=true;$('daMsg').textContent='';
    let err='Could not reach Enfolio. Check your connection.';
    try{
      const {data}=await supabaseC.auth.getSession();
      const r=await fetch(connectorUrl()+'/account/delete',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+data.session.access_token},body:JSON.stringify({password})});
      const b=await r.json();err=r.ok&&b.ok?'':b.error||'That did not finish. Try again.';
    }catch(x){console.error(x);}
    if(err){if($('daGo')){$('daGo').disabled=$('daKeep').disabled=false;bad(err);}return;}
    clearTimeout(saveTimer);saveTimer=null;
    for(const k of ['mendia_space','mendia_ig'])try{localStorage.removeItem(k);}catch(x){}
    fb('warning');closePanel();
    await supabaseC.auth.signOut({scope:'local'});
    toast('Your account was deleted.');
  });
}
async function openInvite(){
  const s=space();if(!s)return;closeSettings();
  panel('Invite '+s.name,`<p class="muted" style="margin-bottom:14px">Your client gets their own login. They can add and edit posts, follow progress, see insights and share references. They can't delete posts or see your ideas, the board, messages, the email list, other clients, or a post you hide from them.</p>
    <div id="invWho"></div><div class="mact"><button class="btn primary" id="invMake">Make an invite link</button></div><div id="invOut" hidden><div class="codebox" id="invLink"></div><p class="muted">Works once, for 14 days. Making a new link turns this one off.</p><button class="btn sm" id="invCopy" style="margin-top:8px">Copy link</button></div>`);
  $('invMake').addEventListener('click',async()=>{
    const {data,error}=await supabaseC.rpc('create_invite',{ws:s.id});
    if(error){console.error(error);fb('error');toast('That did not work. Try again.');return;}
    $('invLink').textContent=homeUrl()+'?invite='+data;$('invOut').hidden=false;$('invMake').textContent='Make a new link';fb('success');
  });
  $('invCopy').addEventListener('click',()=>copyText($('invLink').textContent));
  drawMembers(s);
}
async function drawMembers(s){
  const {data,error}=await supabaseC.rpc('space_members',{ws:s.id});
  if(!$('invWho'))return;
  if(error){$('invWho').textContent='Could not load who has access.';return;}
  $('invWho').innerHTML=data.map(m=>`<div class="setrow"><div><b>${escH(m.email)}</b><span class="muted">Joined ${dayName(m.created_at.slice(0,10))}</span></div><button class="btn sm danger" data-u="${m.user_id}">Remove</button></div>`).join('');
  $('invWho').querySelectorAll('[data-u]').forEach(b=>b.addEventListener('click',async()=>{
    if(!confirm('Remove this person? They lose access right away. The references they added stay.'))return;
    const {error}=await supabaseC.from('workspace_members').delete().eq('workspace_id',s.id).eq('user_id',b.dataset.u);
    if(error){fb('error');toast('That did not work. Try again.');return;}
    fb('warning');drawMembers(s);
  }));
}

/* ---------- onboarding: name, Instagram, references ---------- */
let step=0;
function openSetup(){step=isClient()||space().kind==='client'?1:0;drawSetup();}
function drawSetup(){
  const s=space();if(!s){closeGate();return;}
  const first=isClient()||s.kind==='client'?1:0,total=3-first,who=isClient()?'your':s.kind==='client'?escH(s.name)+'\'s':'your';
  const head=(t,p)=>`<div class="steps" role="img" aria-label="Step ${step-first+1} of ${total}">${[...Array(total)].map((_,i)=>`<i class="${i<=step-first?'on':''}"></i>`).join('')}</div><h1 id="gateTitle">${t}</h1><p class="muted">${p}</p>`;
  const foot=(go,skip='Skip')=>`<div class="gmsg" id="gMsg" role="alert"></div><div class="mact">${step>first?'<button class="btn" type="button" id="sBack">Back</button>':''}<div class="sp"></div><button class="btn" type="button" id="sSkip">${skip}</button><button class="btn primary" id="sGo">${go}</button></div>`;
  if(step===0)gate(head('Name your space',(canManage?'This is where your own accounts live. You can add a separate space for each client later.':'This is where your posts, ideas and numbers live.'))+`<form id="gForm"><div class="field"><label class="lab" for="sName">Name</label><input id="sName" maxlength="60" value="${s.name==='My space'?'':escA(s.name)}" placeholder="Your name or studio"></div>${foot('Next')}</form>`);
  if(step===1){
    gate(head(`Connect ${who} Instagram`,'Add the username and Enfolio shows the live profile. Nobody needs to share a password.')+`<form id="gForm"><div class="field"><label class="lab" for="sIg">Instagram username</label><input id="sIg" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="@username" value="${escA((s.instagram||[]).map(h=>'@'+h).join(', '))}"><span class="muted">Up to 3, separated by commas. The account must be public.</span></div>
      <div class="igbox mini-ig" id="sPrev"></div>${accessHelp(s)}${foot('Next')}</form>`);
    const prev=()=>{const h=$('sIg').value.split(',').map(cleanHandle).filter(Boolean)[0];if($('sPrev').dataset.h===(h||''))return;$('sPrev').dataset.h=h||'';$('sPrev').innerHTML=h?igFrame(h):'<div class="wait">The profile will show here.</div>';};
    let pt;$('sIg').addEventListener('input',()=>{clearTimeout(pt);pt=setTimeout(()=>{if($('sIg'))prev();},700);});prev();
  }
  if(step===2){
    gate(head(isClient()?'Show us what you like':'Add references',isClient()?'Bring in a whole board, folder or your Instagram saves. Enfolio sorts them by kind of reel.':'Bring in a whole board or folder. Enfolio sorts everything by kind of reel.')+`<form id="gForm" class="wide">${sourceFields()}${foot('Finish')}</form>`);
    wireSources();
  }
  $('sSkip').addEventListener('click',()=>nextStep(false));
  if($('sBack'))$('sBack').addEventListener('click',()=>{step--;drawSetup();});
  $('gForm').addEventListener('submit',e=>{e.preventDefault();nextStep(true);});
  const f=$('gateBody').querySelector('input:not([type=file]),textarea');if(f)f.focus();
}
function accessHelp(s){
  const you=s.kind==='client'&&!isClient();
  if(s.kind!=='client')return '';
  const mail=s.contact_email||'the person who manages your account';
  return `<details class="help"><summary>${you?'Want to post or reply for them?':'Let your manager post and reply for you'}</summary><p>${you?'Send your client these steps. They keep their password.':'Optional. You keep your password and can remove access any time.'}</p>
    <ol><li>Switch Instagram to a business or creator account.</li><li>On a computer, open <a href="https://business.facebook.com/settings" target="_blank" rel="noopener noreferrer">Meta Business Suite settings</a> and choose People.</li><li>Invite <b>${escH(mail)}</b>.</li><li>Choose the Instagram account and allow Content, Messages, Community activity and Insights.</li></ol></details>`;
}
async function nextStep(save){
  const go=$('sGo');go.disabled=true;
  const stop=t=>{go.disabled=false;gateMsg(t);};
  if(save&&step===0){const n=$('sName').value.trim();if(n&&!await saveSpace({name:n})){stop('That did not save. Try again.');return;}}
  if(save&&step===1){
    const raw=$('sIg').value.split(',').map(x=>x.trim()).filter(Boolean),hs=[...new Set(raw.map(cleanHandle).filter(Boolean))];
    if(raw.length>3){stop('Add up to 3 accounts.');return;}
    if(raw.some(r=>!cleanHandle(r))){stop('Check the username.');return;}
    if((hs.length||(space().instagram||[]).length)&&!await saveSpace({instagram:hs})){stop('That did not save. Try again.');return;}
  }
  if(save&&step===2&&$('srcLink').value.trim()){if(!await addSource()){go.disabled=false;return;}}
  if(save&&step===2){const r=await saveRefs(gateMsg);if(r<0){go.disabled=false;return;}}
  if(step<2){fb('selection');step++;drawSetup();return;}
  if(!await saveSpace({onboarded:true})){stop('That did not save. Try again.');return;}
  closeGate();fb('success');igShown='';go_home();
}
function go_home(){go('home');hubRender();toast(isClient()?'You\'re all set':'Your space is ready');}

/* ---------- references ---------- */
let refFiles=[];
const refFields=()=>`<div class="field"><label class="lab" for="rLinks">Links</label><textarea id="rLinks" placeholder="Paste Instagram or other links, one per line"></textarea></div>
  <div class="field"><span class="lab">Photos and screenshots</span><div class="mediarow" id="rPics"></div><input type="file" id="rFile" accept="image/*" multiple hidden></div>
  <div class="field"><label class="lab" for="rNote">What do you like about them?</label><input id="rNote" maxlength="500" placeholder="Optional"></div>`;
function wireRefs(){
  refFiles=[];
  const draw=()=>{
    $('rPics').innerHTML=refFiles.map((f,i)=>`<span class="mthumb"><img alt="" src="${f.src}"><button type="button" class="mx" data-i="${i}" aria-label="Remove">×</button></span>`).join('')+'<button type="button" class="maddtile" id="rAdd" aria-label="Add photos">+</button>';
    $('rAdd').addEventListener('click',()=>$('rFile').click());
    $('rPics').querySelectorAll('[data-i]').forEach(b=>b.addEventListener('click',()=>{URL.revokeObjectURL(refFiles[b.dataset.i].src);refFiles.splice(b.dataset.i,1);draw();}));
  };
  $('rFile').addEventListener('change',e=>{
    const all=[...e.target.files].filter(f=>f.type.startsWith('image/')),ok=all.filter(f=>f.size<=20*1048576).slice(0,20-refFiles.length);
    if(ok.length<e.target.files.length)fb('warning'),toast('Some files were left out. Add up to 20 pictures, each under 20 MB.');
    ok.forEach(f=>refFiles.push({file:f,src:URL.createObjectURL(f)}));e.target.value='';draw();
  });
  draw();
}
const igCode=u=>(u.match(/instagram\.com\/(?:[^/]+\/)?(?:reel|reels|p|tv)\/([\w-]+)/i)||[])[1];
function refTitle(u){
  const m=u.match(/instagram\.com\/(?:[^/]+\/)?(reel|reels|p|tv)\//i);
  if(m)return m[1].toLowerCase()==='p'?'Instagram post':'Instagram reel';
  try{return new URL(u).hostname.replace(/^www\./,'');}catch(e){return 'Link';}
}
/* Returns how many were added, or -1 when something needs fixing first. */
async function saveRefs(say){
  const lines=[...new Set($('rLinks').value.split(/\s+/).map(x=>x.trim()).filter(Boolean).map(x=>/^https?:\/\//i.test(x)?x:/^[\w-]+(\.[\w-]+)+\//.test(x)?'https://'+x:x))];
  const bad=lines.find(l=>!safeUrl(l)||l.length>1000);
  if(bad){say('This is not a link: '+bad.slice(0,60));return -1;}
  if(lines.length>50){say('Add up to 50 links at a time.');return -1;}
  const body=$('rNote').value.trim(),src=isClient()?'client':'you',own=src==='you';
  const base={workspace_id:wsId,kind:'save',source:src,category:'Inspiration',body,edited:own,url:'',image:''};
  // Your links use the same id as the weekly pull, so a saved post is never added twice.
  const rows=lines.map(u=>({...base,url:u,title:refTitle(u),external_id:own?(igCode(u)?'ig:'+igCode(u):'url:'+u.replace(/[?#].*$/,'').slice(0,280)):'client:'+crypto.randomUUID()}));
  for(const f of [...refFiles]){
    if(!f.url){const url=await storeFile(f.file);if(!safeUrl(url)){say('A picture did not upload. Try again.');return -1;}f.url=url;}
    rows.push({...base,image:f.url,title:'Picture',external_id:(own?'pic:':'client:')+crypto.randomUUID()});
  }
  if(!rows.length)return 0;
  let q=supabaseC.from('hub_items');
  q=own?q.upsert(rows,{onConflict:'workspace_id,kind,external_id',ignoreDuplicates:true}):q.insert(rows);
  const {data,error}=await q.select();
  if(error){console.error(error);say('Those did not save. Try again.');return -1;}
  hub.items.unshift(...data);refFiles.forEach(f=>URL.revokeObjectURL(f.src));refFiles=[];
  return data.length;
}
function openRefs(){
  if(hub.state!=='ready'){openAuth();return;}
  panel('Add references',`<form id="rfForm" style="margin-top:12px">${sourceFields()}<div class="gmsg" id="rfMsg" role="alert"></div><div class="mact"><div class="sp"></div><button class="btn" type="button" onclick="closePanel()">Cancel</button><button class="btn primary" id="rfGo">Done</button></div></form>`);
  wireSources();
  $('rfForm').addEventListener('submit',async e=>{
    e.preventDefault();$('rfGo').disabled=true;
    if($('srcLink').value.trim()&&!await addSource()){$('rfGo').disabled=false;return;}
    const n=await saveRefs(t=>{$('rfMsg').textContent=t;fb('error');});
    if(n<0){$('rfGo').disabled=false;return;}
    closePanel();if(n){fb('success');toast('Added '+plural(n,'reference'));}hub.kind='save';hubRender();
  });
}

/* ---------- view-only link for your own space ---------- */
function randToken(){return [...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function openShare(fresh){
  if(!(supabaseC&&authUser&&wsId&&!RO))return;
  const msg=$('shareMsg');msg.textContent='';$('shareLink').value='…';$('shareOverlay').classList.add('on');
  let {data,error}=await supabaseC.from('workspaces').select('share_token').eq('id',wsId).single();
  let tok=data&&data.share_token;
  if(!error&&(!tok||fresh===true)){tok=randToken();({error}=await supabaseC.from('workspaces').update({share_token:tok}).eq('id',wsId));}
  if(error){console.error(error);$('shareLink').value='';msg.textContent='Could not get the link. Try again.';return;}
  $('shareLink').value=homeUrl()+'?join='+tok;
  if(fresh===true)msg.textContent='The old link no longer works. People who already joined keep access.';
}
function closeShare(){$('shareOverlay').classList.remove('on');}
$('shareOverlay').addEventListener('click',e=>{if(e.target.id==='shareOverlay')closeShare();});
async function copyShare(){const v=$('shareLink').value;if(v&&v!=='…')copyText(v);}
$('shareBtn').addEventListener('click',()=>{closeSettings();openShare();});
