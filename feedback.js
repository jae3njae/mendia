/* Touch, sound and motion feedback, named after Apple's haptic patterns:
 *   selection  a value is changing: tabs, filters, crossing calendar days while dragging
 *   light / medium / rigid  things touching: opening a tile, picking a card up, snapping it into place
 *   success / warning / error  how an action turned out
 * Android browsers can vibrate. iPhone browsers can't use the vibration API: up to iOS 26.4 toggling a
 * native switch gives one tap, and later versions give none. Computers get sound and motion only. */
const FB=(()=>{
  const get=(k,d)=>{try{const v=localStorage.getItem(k);return v===null?d:v==='1';}catch(e){return d;}};
  const set=(k,v)=>{try{localStorage.setItem(k,v?'1':'0');}catch(e){}};
  const touch=matchMedia('(pointer:coarse)').matches;
  const canVibrate=touch&&'vibrate' in navigator;
  const canSwitch=touch&&!canVibrate&&'switch' in document.createElement('input');
  const on={touch:get('mendia_touch',true),sound:get('mendia_sound',!touch)};
  const buzz={selection:6,light:10,medium:18,rigid:[9],success:[12,70,22],warning:[24,110,14],error:[14,55,14,55,24,55,10]};
  // [start ms, pitch, loudness, length ms]
  const tones={selection:[[0,1900,.012,14]],light:[[0,900,.03,24]],medium:[[0,420,.05,38]],rigid:[[0,1300,.04,18],[14,300,.045,36]],
    success:[[0,760,.035,50],[80,1140,.04,85]],warning:[[0,620,.04,70],[120,470,.035,80]],error:[[0,300,.045,45],[70,300,.045,45],[140,260,.05,60],[215,220,.035,80]]};
  let ctx,last=0,sw;
  function sound(name){
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
    ctx=ctx||new AC();
    if(ctx.state==='suspended')ctx.resume();
    for(const [at,f,v,len] of tones[name]){
      const t=ctx.currentTime+at/1000,o=ctx.createOscillator(),g=ctx.createGain();
      o.type='sine';o.frequency.setValueAtTime(f,t);o.frequency.exponentialRampToValueAtTime(f*.7,t+len/1000);
      g.gain.setValueAtTime(v,t);g.gain.exponentialRampToValueAtTime(.0001,t+len/1000);
      o.connect(g).connect(ctx.destination);o.start(t);o.stop(t+len/1000+.02);
    }
  }
  function tap(){
    if(!sw){
      sw=document.createElement('label');sw.setAttribute('aria-hidden','true');sw.style.display='none';
      const i=document.createElement('input');i.type='checkbox';i.setAttribute('switch','');i.tabIndex=-1;sw.appendChild(i);document.head.appendChild(sw);
    }
    sw.click();
  }
  function play(name){
    const n=performance.now(),big=name==='success'||name==='warning'||name==='error';
    if(!big&&n-last<45)return;          // never stack taps into a buzz
    last=n;play.last=name;
    if(navigator.userActivation&&!navigator.userActivation.hasBeenActive)return;
    if(on.touch){if(canVibrate)navigator.vibrate(buzz[name]);else if(canSwitch)tap();}
    if(on.sound)sound(name);
  }
  return {play,on,canTouch:canVibrate||canSwitch,
    toggle(k){on[k]=!on[k];set('mendia_'+k,on[k]);if(on[k])play('success');},
    move(el,cls){if(!el)return;el.classList.remove(cls);void el.offsetWidth;el.classList.add(cls);setTimeout(()=>el.classList.remove(cls),450);}};
})();
const fb=FB.play;
document.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('button,summary,a.btn');
  if(!b||b.disabled||b.dataset.fb==='off')return;
  if(b.closest('.rail,.side,.seg,.swrow,.topmenu,.vgrid,.cgrid'))fb('selection');else fb('light');
},true);
document.addEventListener('change',e=>{if(e.isTrusted&&e.target.matches('select,input[type=checkbox],input[type=date]'))fb('selection');},true);
/* drag and drop: lift, a tick for each new target, snap on drop */
let fbOver=null;
document.addEventListener('dragstart',e=>{if(e.target.draggable){fb('medium');fbOver=null;}});
document.addEventListener('dragover',e=>{const t=e.target.closest&&e.target.closest('.day,.srow[data-folder],.ftile[data-folder]');if(t&&t!==fbOver)fb('selection');fbOver=t;});
