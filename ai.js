/* Enfolio's AI: Write script and Suggest posts. It stays off until the owner of the space turns it on,
   and nothing it writes is saved until someone saves it. The server decides who can use it and what is sent (supabase/functions/enfolio/ai.ts). */
let ai={},aiBusy=null;
const aiShown=()=>!!ai.ready&&ai.ws===wsId&&useAI();
async function aiCall(body){
  try{
    const {data}=await supabaseC.auth.getSession();if(!data.session)return {error:'Log in again.'};
    const r=await fetch(connectorUrl()+'/ai',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+data.session.access_token},body:JSON.stringify({space:wsId,...body})});
    const d=await r.json();return r.ok||d.error?d:{error:'Something went wrong. Try again.'};
  }catch(e){return {error:'That did not go through. Check your connection and try again.'};}
}
async function aiLoad(){
  const ws=wsId;if(ai.ws!==ws)ai={ws};
  if(ws&&useAI()&&me.account){const d=await aiCall({what:'status'});if(ws!==wsId)return;ai=d.ready===true?{ws,ready:true,on:d.on,owner:d.owner,left:d.left}:{ws};}
  aiDraw();
}
function aiDraw(){
  const s=aiShown();$('aiRow').hidden=!s;$('hScript').hidden=!s;$('askPosts').hidden=!(s&&hub.kind==='idea'&&hub.state==='ready');
  if(!s)return;
  $('aiState').textContent=ai.on?`On. ${plural(ai.left,'use')} left this month`:ai.owner?'Off':'Off. Only the owner of this space can turn it on';
  $('aiBtn').hidden=!ai.owner;$('aiBtn').textContent=ai.on?'Turn off':'Turn on';
}
/* What people agree to. Keep it the same as ai.ts and the privacy policy. */
function aiConsent(then){
  const shared=space().kind==='client';
  panel('Turn on AI',`<p>It writes scripts and suggests posts using ${shared?'this space':'your own work'}. When someone presses one of those buttons, Enfolio sends what it needs to Claude, made by Anthropic.</p>
    <p class="lab" style="margin-top:14px">Sent</p><p>Ideas, captions, saved references with your notes, trends, folder names and post numbers.</p>
    <p class="lab" style="margin-top:12px">Never sent</p><p>Messages, comments, your email list, your login or email address, photos, videos, and posts hidden from a client. Links, usernames, emails and phone numbers are taken out of the text when Enfolio recognizes them.</p>
    <p style="margin-top:12px">Anthropic doesn't train on it, and normally deletes it within 30 days. ${shared?'Make sure your client is fine with this first.':'A manager you add can use it here too.'} <a href="privacy.html#ai" target="_blank" rel="noopener">Privacy policy</a></p>
    <div class="mact"><div class="sp"></div><button class="btn" onclick="closePanel()">Not now</button><button class="btn primary" id="aiYes">Turn on AI</button></div>`);
  $('aiYes').addEventListener('click',async()=>{$('aiYes').disabled=true;if(await aiSwitch(true)){closePanel();fb('success');toast('AI is on');if(then)then();}else if($('aiYes'))$('aiYes').disabled=false;});
}
async function aiSwitch(on){
  const ws=wsId,{error}=await supabaseC.rpc('ai_switch',{ws,to_on:on});
  if(error){fb('error');toast('That did not work. Try again.');return false;}
  if(ws===wsId){ai.on=on;aiDraw();}return true;
}
document.getElementById('aiBtn').addEventListener('click',async()=>{if(!ai.on){closeSettings();aiConsent();}else if(await aiSwitch(false)){fb('tap');toast('AI is off');}});
/* True when it can run now. Otherwise it says why, or asks first. */
function aiGo(then,say){
  if(aiBusy){say('One is already being written. Give it a minute.');return false;}
  if(!ai.on){if(ai.owner)aiConsent(then);else say('AI is off. The owner of this space can turn it on in Settings.');return false;}
  if(ai.left<1){say("You've used all your AI for this month. It starts again on the 1st.");return false;}
  return true;
}
function aiDone(d){
  aiBusy=null;if(!d.error)ai.left=Math.max(0,ai.left-1);if(d.stop==='off')ai.on=false;if(d.stop==='limit')ai.left=0;aiDraw();
}

/* ---------- Write script: fills in the open idea, with a way back ---------- */
const AI_FIELDS=['hHook','hBeats','hBody'];
function aiNote(text,undo){
  $('hAi').innerHTML=text?`<span>${escH(text)}</span>${undo?'<button class="btn sm" id="hUndo">Undo</button>':''}`:'';$('hAi').hidden=!text;
  if(undo)$('hUndo').addEventListener('click',()=>{AI_FIELDS.forEach(f=>$(f).value=undo[f]);aiNote('');fb('tap');});
}
function aiReset(){$('hScript').disabled=false;$('hScript').textContent='Write script';aiNote('');}   // called whenever an idea is opened or closed
async function writeScript(){
  const say=t=>{fb('error');aiNote(t);};
  if(!$('hName').value.trim()){badIdea('Give the idea a title first.');return;}
  $('hMsg').textContent='';
  if(!aiGo(writeScript,say))return;
  const run=aiBusy={},was=Object.fromEntries(AI_FIELDS.map(f=>[f,$(f).value])),open=hub.opened;
  $('hScript').disabled=true;$('hScript').textContent='Writing…';aiNote('Writing your script. This can take up to a minute.');
  const d=await aiCall({what:'script',idea:{title:$('hName').value.trim(),hook:was.hHook,beats:was.hBeats,body:was.hBody,format:$('hFmt').value.trim(),why:$('hWhy').value.trim(),folder:$('hFolder').value}});
  aiDone(d);if(hub.opened!==open||!$('hubOverlay').classList.contains('on'))return;      // they moved on, so leave the new screen alone
  aiReset();
  if(d.error){say(d.error);return;}
  const now=Object.fromEntries(AI_FIELDS.map(f=>[f,$(f).value]));                          // what they typed while waiting comes back with Undo
  $('hHook').value=d.hook;$('hBeats').value=d.shots.join('\n');$('hBody').value=d.caption;
  aiNote('Written by AI, so check it first. Nothing is saved until you press Save.',now);fb('success');$('hAi').scrollIntoView({block:'nearest'});
}
document.getElementById('hScript').addEventListener('click',writeScript);

/* ---------- Suggest posts: pick the ones to keep ---------- */
const aiDay=d=>new Date(d+'T12:00').toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'});
async function suggestPosts(){
  const say=t=>{fb('error');toast(t);};if(!aiGo(suggestPosts,say))return;
  const ws=wsId,t=new Date(),today=[t.getFullYear(),String(t.getMonth()+1).padStart(2,'0'),String(t.getDate()).padStart(2,'0')].join('-');aiBusy={};
  panel('Suggested posts','<p id="aiWait" role="status" class="aiwait">Looking at your saves, posts and numbers. This can take up to a minute.</p><div class="mact"><div class="sp"></div><button class="btn" onclick="closePanel()">Cancel</button></div>');
  const d=await aiCall({what:'posts',today});aiDone(d);
  if(!$('aiWait')||ws!==wsId)return;
  if(d.error||!d.posts.length){fb('error');$('aiWait').textContent=d.error||'Nothing came back. Try again.';return;}
  fb('success');
  $('spaceBody').innerHTML=`<h2 id="spaceTitle">Suggested posts</h2><p class="muted" style="margin:4px 0 12px">Written by AI, so check them first. Only the ones you add are saved.</p><div class="aiposts">${d.posts.map((p,n)=>`<label><input type="checkbox" value="${n}" checked><span><b>${escH(p.title)}</b><span>${escH(p.hook)}</span><span class="muted">${escH([p.format,p.date&&aiDay(p.date),p.folder].filter(Boolean).join(' · '))}</span><span class="muted">${escH(p.why)}</span></span></label>`).join('')}</div>
    <div class="mact"><div class="sp"></div><button class="btn" onclick="closePanel()">Close</button><button class="btn primary" id="aiAdd"></button></div>`;
  const on=()=>[...$('spaceBody').querySelectorAll('input:checked')].map(c=>d.posts[c.value]),btn=$('aiAdd'),count=()=>{const n=on().length;btn.textContent=n?'Add '+plural(n,'idea'):'Add ideas';btn.disabled=!n;};
  $('spaceBody').querySelectorAll('input').forEach(c=>c.addEventListener('change',()=>{fb('tap');count();}));count();
  btn.addEventListener('click',async()=>{
    btn.disabled=true;const rows=on().map(p=>({workspace_id:ws,kind:'idea',external_id:'you:'+crypto.randomUUID(),source:'you',edited:true,title:p.title,hook:p.hook,format:p.format,why:p.why,folder:p.folder,planned_date:p.date,status:'idea',account:hub.account||''}));
    const {data,error}=await supabaseC.from('hub_items').insert(rows).select();
    if(error){fb('error');toast('That did not save. Try again.');btn.disabled=false;return;}
    if(ws===wsId){hub.items.unshift(...data);hubRender();}closePanel();fb('success');toast(plural(data.length,'idea')+' added');
  });
}
document.getElementById('askPosts').addEventListener('click',suggestPosts);
