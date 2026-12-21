import {Pcm16} from './audio.mjs';
import {findNumbers,numberStatus} from './numbers.mjs?v=offline-2026.12.21-7';
import {FrameBuffer} from './buffer.mjs?v=offline-2026.12.21-7';
import {joinSegments,collapseRepeats,isRepetitive,capSegment,shouldStartNewParagraph,normalizePunct,isBoxFull,pruneCount} from './accumulate.mjs?v=offline-2026.12.21-7';
import {Reconnector,ROTATE_MS} from './reconnect.mjs?v=offline-2026.12.21-7';
import {swapDirection,readoutResumeDelayMs,silenceFrame,levelRms,DEAD_LEVEL,SPEECH_LEVEL,captureVerdict,asrSilentVerdict,readoutOutcome,READOUT_MAX_RETRIES} from './interactive.mjs?v=offline-2026.12.21-7';
const $=id=>document.getElementById(id), status=$('status'), lines=$('lines'), preview=$('preview');
const invite=new URLSearchParams(location.hash.slice(1)).get('invite')||new URLSearchParams(location.search).get('invite');
let stored=null;try{stored=localStorage.getItem('inviteToken');}catch{}
const token=/^[A-Za-z0-9_-]{32,120}$/.test(invite||'')?invite:(/^[A-Za-z0-9_-]{32,120}$/.test(stored||'')?stored:null);
if(token)try{localStorage.setItem('inviteToken',token);}catch{}
const NO_TOKEN_MSG='图标缺少邀请码，请用 Ben 发的完整链接在 Safari 打开后重新添加图标';
// Keep invite in query (not hash) so Add to Home Screen captures it in the icon URL.
if(token){const q=new URLSearchParams(location.search);if(q.get('invite')!==token||location.hash){q.set('invite',token);history.replaceState(null,'',location.pathname+'?'+q.toString());}}
let lang='en', target='zh', active=null, disclosed=false, voiceMode=false;
// Readout defaults OFF on every open (echo risk with speaker); iOS may restore
// form state in standalone mode, so force-uncheck on load and pageshow.
const forceSpeakOff=()=>{if(voiceMode)return;try{$('speak').checked=false;}catch{}};forceSpeakOff();window.addEventListener('pageshow',forceSpeakOff);
const now=()=>performance.now();
const fm=x=>(x/1000).toFixed(2)+' s';
function say(s,alert=false){status.textContent=s;status.classList.toggle('alert',alert);}
// Mic level meter (C-24): visible proof of capture. Bar moves = really hearing.
let levelEl=null,levelFill=null,levelShownAt=0;
function showLevel(rms,speaking){
  const t=now();if(t-levelShownAt<120)return;levelShownAt=t;
  if(!levelEl){levelEl=$('level');levelFill=$('level-fill');}
  if(!levelEl)return;
  levelEl.hidden=false;
  const pct=speaking?0:Math.min(100,Math.round(Math.sqrt(rms)*220));
  levelFill.style.width=pct+'%';
  levelEl.classList.toggle('dead',!speaking&&rms<=DEAD_LEVEL);
}
const listeningText=s=>s.mock?'仅本地功能模拟，不代表真实识别。':'正在听'+({zh:'中文',en:'英文'}[s.lang])+'…';
// Screen wake lock (Ben 2026-12-21): the phone drives the big screen for the
// whole lecture, including while the mic is stopped between segments (stop
// is to keep audience noise out, not to end the session). Acquire on the
// first tap, never release on stop, re-acquire whenever the page returns
// to the foreground or the system drops the lock.
let wakeLock=null,wakeWanted=false;
async function keepAwake(){
  wakeWanted=true;
  if(wakeLock||document.visibilityState!=='visible'||!navigator.wakeLock?.request)return;
  try{wakeLock=await navigator.wakeLock.request('screen');
    wakeLock.addEventListener?.('release',()=>{wakeLock=null;
      if(wakeWanted&&document.visibilityState==='visible')keepAwake();});
  }catch{wakeLock=null;} // unsupported/denied: lecture continues, screen may dim
}
document.addEventListener('pointerdown',()=>keepAwake(),{passive:true});
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible'&&wakeWanted)keepAwake();});
const DIR_LABEL={'zh-en':'中文 → 英文','en-zh':'英文 → 中文'};
function update(){
  $('start').disabled=!token||!disclosed||!$('consent').checked||!!active;$('stop').disabled=!active;
for(const l of ['zh-en','en-zh'])$(l).setAttribute('aria-pressed',String(l===lang+'-'+target));
  // While listening, fold controls into a compact bar so subtitles fill the screen.
  document.body.classList.toggle('listening',!!active);
  $('compact').hidden=!active;
  $('compact-dir').textContent=DIR_LABEL[lang+'-'+target]||'';
  $('mode-subtitle').setAttribute('aria-pressed',String(!voiceMode));
  $('mode-voice').setAttribute('aria-pressed',String(voiceMode));
  $('swap-row').hidden=!voiceMode;
  document.body.classList.toggle('voice',voiceMode);
}
// Space switches mic stop/resume for the TA at the computer (top-right
// stop button stays); no bottom bar, it blocked the subtitles (Ben).
function toggleMic(){
  keepAwake();unlockTTS();
  if(active)stop();
  else if(!$('start').disabled)startListening();
}
document.addEventListener('keydown',e=>{
  if(e.code!=='Space'||e.repeat)return;
  const el=document.activeElement;
  if(el&&['INPUT','TEXTAREA','SELECT'].includes(el.tagName)&&el.type!=='checkbox')return;
  if(el?.isContentEditable)return;
  if(!active&&$('start').disabled)return; // let Space still tick consent etc.
  e.preventDefault();toggleMic();});
document.addEventListener('keyup',e=>{
  if(e.code==='Space'&&document.activeElement?.tagName==='BUTTON')e.preventDefault();});
// Auto-reconnect: provider/session failures keep the mic capturing (frames
// ring-buffer and replay on ready) instead of stopping. Only repeated
// failure gives up with a loud manual-restart prompt.
function scheduleReconnect(s,reason){
  if(active!==s||s.dead||s.reconnectTimer)return;
  const delay=s.reconnector.plan(reason);
  if(delay===null){
    if(reason==='invite_required'||reason==='limit_reached')
      stop('⚠ '+(errors[reason]||'连接已结束')+'，麦克风已关闭。',true);
    else stop('⚠ 自动重连多次失败，麦克风已关闭。请检查网络后点「开始」重新连接。',true);
    return;
  }
  s.ready=false;clearTimeout(s.rotateTimer);clearTimeout(s.timer);
  if(s.socket){s.socket.onclose=null;s.socket.onerror=null;try{s.socket.close();}catch{}}
  if(s.pending>0&&s.bubble){for(const row of s.rows.values())row.finished=true;
    s.pending=0;if(s.bubble)s.bubble.pending=0;s.dstPreview='';appendDst(s,'（连接中断，上一句译文未出，原文已保留）',null,s.bubble);}
  say('连接中断，正在自动重连…（第 '+s.reconnector.attempts+' 次）麦克风保持开启，请继续说话');
  s.reconnectTimer=setTimeout(()=>{s.reconnectTimer=null;connect(s);},delay);
}
function connect(s){
  if(active!==s||s.dead)return;
  const gen=++s.gen;s.ready=false;
  const ws=new WebSocket('wss://thai-suath-test-lftehsjtoz.cn-beijing.fcapp.run/stream');s.socket=ws;
  ws.onopen=()=>{if(active===s&&s.gen===gen)ws.send(JSON.stringify({type:'start',invite:token,consent:true,language:s.lang,target:s.target,glossary:'drm21'}));};
  ws.onclose=()=>{if(active===s&&s.gen===gen)scheduleReconnect(s,'ws_close');};
  ws.onerror=()=>{if(active===s&&s.gen===gen)scheduleReconnect(s,'ws_error');};
  ws.onmessage=e=>{if(s.gen!==gen)return;try{onMessage(s,JSON.parse(e.data));}catch{}};
  clearTimeout(s.timer);
  s.timer=setTimeout(()=>{if(active===s&&s.gen===gen&&!s.ready)scheduleReconnect(s,'ready_timeout');},15000);
}
// Follow-latest: new subtitles always roll into view; user scroll-up pauses
// follow for 6s, then it resumes. Old near-bottom-only logic froze once a
let followLatest=true,followTimer=null,programmaticScroll=false;
const nearBottom=()=>lines.scrollHeight-lines.scrollTop-lines.clientHeight<80;
lines.addEventListener('scroll',()=>{if(programmaticScroll)return;
  if(nearBottom()){followLatest=true;clearTimeout(followTimer);}
  else{followLatest=false;clearTimeout(followTimer);
    followTimer=setTimeout(()=>{followLatest=true;scrollLatest(true);},3000);}},{passive:true});
// Coalesced: fast speech fires partials many times a second; queueing a
// double-rAF scroll per partial lags behind the speaker. One pending scroll
// at a time, smooth so the big screen rolls instead of jumping.
// Paced roll: fast native speech made subtitles fly past unreadably (Ben).
// Each scroll move dwells: at most one move per DWELL_MS, pending moves
// coalesce, so a finished segment stays on screen long enough to read
// before the next roll. Partials (non-force) never yank the screen.
const DWELL_MS=1600;
let scrollQueued=false,lastScrollAt=0,scrollTimer=null;
function scrollLatest(force=false){if(!followLatest&&!force)return;
  if(scrollQueued)return;
  const wait=Math.max(0,lastScrollAt+DWELL_MS-Date.now());
  if(wait>0){if(!scrollTimer)scrollTimer=setTimeout(()=>{scrollTimer=null;scrollLatest(force);},wait);return;}
  scrollQueued=true;lastScrollAt=Date.now();
  requestAnimationFrame(()=>{scrollQueued=false;programmaticScroll=true;
    try{lines.scrollTo({top:lines.scrollHeight,behavior:'smooth'});}
    catch{lines.scrollTop=lines.scrollHeight;}
    setTimeout(()=>{programmaticScroll=false;},700);});}
// Delete oldest boxes once the screen fills (continuous lecture flow).
// The current box is never deleted; translations for a pruned box still
// arrive into its detached node harmlessly and readout is unaffected.
function pruneBoxes(s){
  // Keep about one screenful: oldest boxes are deleted as new content
  // arrives, so a long segment rolls screen by screen with no manual clear.
  // Remeasure after each deletion; never delete the current box.
  for(let guard=0;guard<40;guard++){
    const kids=[...lines.children];
    const n=pruneCount({count:kids.length,totalH:lines.scrollHeight,
      viewH:lines.clientHeight,heights:kids.map(k=>k.offsetHeight+16)});
    if(!n||!lines.firstElementChild||lines.firstElementChild===s?.bubble?.entry)break;
    lines.firstElementChild.remove();
  }
}
function setMicMuted(s,muted){try{s.stream?.getAudioTracks().forEach(t=>{t.enabled=!muted;});}catch{}}
// C-23: during readout the capture gate discards real audio; without frames
// the cloud ASR session starves for the whole readout and may not resume.
// Send mu-law silence frames instead so the session stays alive, and never
// disable the mic track (iOS Safari may not restart capture on re-enable).
function startSilenceKeepalive(s){
  if(s.silenceTimer)return;
  s.silenceTimer=setInterval(()=>{
    if(active===s&&(s.speaking>0||s.rebuilding)&&s.ready&&s.socket?.readyState===WebSocket.OPEN){
      try{s.socket.send(silenceFrame());}catch{}}
  },100);
}
function stopSilenceKeepalive(s){if(s?.silenceTimer){clearInterval(s.silenceTimer);s.silenceTimer=null;}}
// Prefer a native voice matching the readout language; refresh when voices load.
let voices=[];
function loadVoices(){try{voices=speechSynthesis.getVoices()||[];}catch{voices=[];}}
if(window.speechSynthesis){loadVoices();speechSynthesis.addEventListener?.('voiceschanged',loadVoices);}
function pickVoice(lang){if(!voices.length)loadVoices();
  const normLang=v=>(v.lang||'').replace('_','-').toLowerCase(), want=lang.toLowerCase();
  return voices.find(v=>normLang(v)===want)||voices.find(v=>normLang(v).startsWith(want.split('-')[0]+'-'))||null;}
// iOS Safari silently drops speechSynthesis.speak() calls made outside a user
// gesture (C-19: translation arrived async over WebSocket, text showed, no
// voice). Unlock inside the tap itself with a silent utterance; after that,
// async speaks are allowed. Keep a reference: Safari may GC the utterance.
let ttsUnlocked=false,ttsKeep=null;
function unlockTTS(){
  if(!window.speechSynthesis)return;
  loadVoices();
  try{speechSynthesis.resume();}catch{} // iOS can leave the synth paused after cancel()
  if(ttsUnlocked)return;
  try{
    const u=new SpeechSynthesisUtterance(' ');u.volume=0;u.rate=10;
    ttsKeep=u;u.onend=u.onerror=()=>{ttsUnlocked=true;};
    speechSynthesis.speak(u);ttsUnlocked=true;
  }catch{}
}
const norm=t=>(t||'').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
function lev(a,b){const m=a.length,n=b.length;if(!m||!n)return Math.max(m,n);
  let prev=Array.from({length:n+1},(_,j)=>j);
  for(let i=1;i<=m;i++){const cur=[i];for(let j=1;j<=n;j++)cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));prev=cur;}
  return prev[n];}
function similar(a,b){a=norm(a);b=norm(b);if(a.length<2||b.length<2)return false;
  if(a.includes(b)||b.includes(a))return true;
  return 1-lev(a,b)/Math.max(a.length,b.length)>=0.6;}
const scriptOf=t=>/[\u0e00-\u0e7f]/.test(t)?'th':/[\u4e00-\u9fff]/.test(t)?'zh':/[a-z]/i.test(t)?'en':null;
// Echo fragments arrive while readout plays or within 1s after the gate lifts (server VAD
// splices residual readout audio). Suppress only inside that window, and only when
// the segment resembles the readout/recent source or is in the readout's language.
function isEcho(s,text){
  const r=s.readout;if(!r||now()>r.until)return false;
  if(isRepetitive(text))return true; // echo-driven hallucination signature
  if(similar(text,r.text)||similar(text,r.src))return true;
  const sc=scriptOf(text);
  return sc!==null&&sc===s.target&&sc!==s.lang&&norm(text).length<=Math.max(12,norm(r.text).length);
}
function stop(message='已停麦 / Stopped',alert=false){
  const s=active;active=null;preview.textContent='';cancelPartial();
  // Segment flow: lecturer stops the mic so the tool finishes translating
  // this segment, then taps Start for the next. Keep receiving this
  // segment's finals/translations after stop (draining) instead of
  // dropping them; the next segment can start meanwhile.
  if(s){s.dead=true;s.draining=true;clearTimeout(s.reconnectTimer);clearTimeout(s.rotateTimer);}
  try{speechSynthesis.cancel();}catch{}
  if(s){
    clearTimeout(s.timer);clearInterval(s.watchdog);clearInterval(s.healthTimer);stopSilenceKeepalive(s);s.buffer?.clear();clearTimeout(s.unmuteTimer);clearTimeout(s.speakFallback);s.speaking=0;s.speakQueue=[];s.readout=null;setMicMuted(s,false);
    if(s.socket){s.socket.onclose=null;
      if(s.socket.readyState===WebSocket.OPEN)s.socket.send('{"type":"stop"}');}
    try{s.input?.disconnect();s.node?.disconnect();s.sink?.disconnect();}catch{}
    s.stream?.getTracks().forEach(t=>t.stop());
    s.context?.close().catch(()=>{});
    const drainUntil=now()+20000;
    const drainCheck=()=>{
      const waiting=[...s.rows.values()].some(r=>!r.finished);
      if(waiting&&now()<drainUntil){s.drainTimer=setTimeout(drainCheck,1000);return;}
      s.draining=false;
      let lost=false;for(const row of s.rows.values())if(!row.finished){row.finished=true;lost=true;}
      if(lost&&s.bubble){s.pending=0;s.bubble.pending=0;appendDst(s,'（部分翻译暂不可用，已保留原文）',null,s.bubble);}
      try{s.socket?.close();}catch{}};
    s.drainTimer=setTimeout(drainCheck,1000);
  }
  say(message,alert);update();
}
for(const l of ['zh-en','en-zh'])$(l).onclick=()=>{const[a,b]=l.split('-');if(lang!==a||target!==b){stop();lang=a;target=b;say(token?'方向已切换，点开始':NO_TOKEN_MSG);update();}};
$('consent').onchange=()=>{if(!$('consent').checked&&active)stop();update();};
$('speak').onchange=()=>{if($('speak').checked)unlockTTS();
  if(!$('speak').checked){try{speechSynthesis.cancel();}catch{}
  if(active){active.speakQueue=[];active.speakGen=(active.speakGen||0)+1;stopSilenceKeepalive(active);clearTimeout(active.unmuteTimer);clearTimeout(active.speakFallback);active.speaking=0;active.readout=null;active.audioZero=null;active.pcm?.reset();setMicMuted(active,false);if(active.ready)say(listeningText(active));}}};
$('replay').onclick=()=>{unlockTTS();hideReplay();
  if(active&&active.lastReadout){const it=active.lastReadout;active.lastReadout=null;
    enqueueSpeak(active,it.text,it.src);}};
$('stop').onclick=()=>stop();$('compact-stop').onclick=()=>stop();
$('clear').onclick=()=>{lines.innerHTML='';preview.textContent='';followLatest=true;if(active){active.bubble=null;active.srcText='';active.dstText='';active.dstPreview='';active.dstPreviewId=null;active.pending=0;for(const row of active.rows.values())row.finished=true;}};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&active)stop('页面已离开前台，麦克风已关闭');});
window.addEventListener('pagehide',()=>{if(active)stop();});
const errors={invite_required:'邀请不正确或已失效',limit_reached:'额度已用完，请联系 Ben 加额度后再刷新页面 / Quota used up, please contact Ben and refresh',session_limit:'本次测试已到时间上限',provider_unavailable:'云端识别暂不可用',provider_timeout:'云端识别连接超时',provider_error:'云端识别返回错误',provider_closed:'云端识别连接断开',network_slow:'网络拥堵，已停麦'};

// Critical numbers must never pass silently: highlight numerals and badge the
// card; red badge when source/translation values disagree (Lily review gate).
function renderHighlighted(el,text){
  el.textContent='';let pos=0;
  for(const n of findNumbers(text)){
    if(n.start>pos)el.append(document.createTextNode(text.slice(pos,n.start)));
    const mark=document.createElement('mark');mark.textContent=n.text;el.append(mark);pos=n.end;
  }
  if(pos<text.length)el.append(document.createTextNode(text.slice(pos)));
}
function updateNumberBadge(s,bubble=s.bubble,srcText=s.srcText,dstText=s.dstText,pending=s.pending){
  if(!bubble)return;
  let st=numberStatus(srcText,dstText||null);
  if(st==='mismatch'&&pending>0)st='check'; // translations still arriving; not yet a verdict
  const row=bubble;
  if(st==='none'){row.badge.hidden=true;return;}
  row.badge.hidden=false;
  row.badge.className='num-badge '+(st==='mismatch'?'num-danger':'num-warn');
  row.badge.textContent=st==='mismatch'?'⚠ 数字不一致，请确认 / Numbers do not match, please check':'数字请核对 / Please check the numbers';
}
// One box per listening session (like a chat bubble): source segments accumulate
// into one paragraph on top, translations into one paragraph below, however many
// pauses split the speech. Stop/start or direction change begins a new box;
// old boxes stay above for re-reading.
function ensureBubble(s){
  if(s.bubble)return s.bubble;
  const entry=document.createElement('article');entry.className='session';
  const badge=document.createElement('p');badge.className='num-badge';badge.hidden=true;
  const text=document.createElement('p');text.className='src-accum';text.lang=s.lang;
  const translation=document.createElement('p');translation.className='translated';translation.lang=s.target;
  translation.textContent='正在翻译…';
  const timing=document.createElement('p');timing.className='timing';
  entry.append(badge,text,translation,timing);lines.append(entry);
  s.bubble={entry,badge,text,translation,timing,srcText:'',dstText:'',pending:0};
  pruneBoxes(s);
  return s.bubble;
}
// Roll to a fresh box; old box stays above for re-reading. Used by the
// screen-full rule and the pause rule (C-22: resume after >6s = new paragraph).
function rollBox(s){s.bubble=null;s.srcText='';s.dstText='';s.dstPreview='';s.dstPreviewId=null;}
function maybeRollForPause(s,speechStartAt){
  if(shouldStartNewParagraph({hasContent:!!(s.bubble&&s.srcText),lastFinalAt:s.lastFinalAt,speechStartAt,pending:0})) // pending no longer blocks: translations route to their own box
    rollBox(s);
}
// Translation area = confirmed translations + grey preview of the sentence
// still being spoken (backend translation-partial, v16) + pending indicator.
// Preview is display-only: never spoken, never counted for number badge.
function renderDst(s,bubble=s.bubble){
  if(!bubble)return;
  const current=bubble===s.bubble;
  const dstText=current?s.dstText:bubble.dstText;
  const pending=current?s.pending:bubble.pending;
  const el=bubble.translation;
  renderHighlighted(el,dstText);
  const sep=dstText&&!/\s$/.test(dstText)&&s.target==='en'?' ':'';
  if(current&&s.dstPreview){const span=document.createElement('span');span.className='partial-live';
    span.textContent=sep+s.dstPreview;el.append(span);}
  else if(pending>0){const span=document.createElement('span');span.className='partial-live';
    span.textContent=sep+'正在翻译…';el.append(span);}
  else if(!dstText)el.textContent='正在翻译…';
}
// Translations are routed to the box their sentence started in, so rolling
// to a fresh box mid-lecture (fast speaker, translations still landing)
// never mixes sentences or drops a translation.
function appendDst(s,seg,id,bubble=s.bubble){
  if(!bubble)return;
  bubble.dstText=joinSegments(bubble.dstText,seg);
  if(bubble===s.bubble)s.dstText=bubble.dstText;
  if(!id||s.dstPreviewId===id){s.dstPreview='';s.dstPreviewId=null;}
  renderDst(s,bubble);
  updateNumberBadge(s,bubble,bubble.srcText,bubble.dstText,bubble===s.bubble?s.pending:bubble.pending);
  pruneBoxes(s);
}
// Live partial inside the bubble (grey, like dictation): words grow while
// speaking; final replaces it via accumulated srcText.
let partialTimer=null,partialPending=null,partialLastAt=0;
function cancelPartial(){clearTimeout(partialTimer);partialTimer=null;partialPending=null;}
function renderPartial(s,text){
  // Fast native speech: partials can arrive faster than the big-screen DOM
  // can repaint. Leading edge renders at once (no added latency), then keep
  // only the latest and repaint at most every 80ms; finals cancel the queue.
  if(text){const wait=80-(now()-partialLastAt);
    if(wait<=0){cancelPartial();partialLastAt=now();renderPartialNow(s,text);return;}
    partialPending={s,text};
    if(partialTimer)return;
    partialTimer=setTimeout(()=>{partialTimer=null;partialLastAt=now();
      const p=partialPending;partialPending=null;
      if(p&&active===p.s)renderPartialNow(p.s,p.text);},wait);
    return;}
  cancelPartial();
  renderPartialNow(s,text);
}
function renderPartialNow(s,text){
  const bubble=ensureBubble(s);
  renderHighlighted(bubble.text,s.srcText);
  if(text){const span=document.createElement('span');span.className='partial-live';
    span.textContent=(s.srcText&&!/\s$/.test(s.srcText)&&s.lang==='en'?' ':'')+text;
    bubble.text.append(span);}
  scrollLatest();
}
// Sentence-by-sentence readout queue (interactive voice mode): translations
// are spoken in order, mic muted for the whole queue, echo gate per sentence.
// Subtitle mode with readout on uses the same queue instead of cancelling.
function enqueueSpeak(s,text,src){
  (s.speakQueue=s.speakQueue||[]).push({text,src,retries:0});
  if(s.speaking>0)return;
  const next=()=>{
    const item=s.speakQueue?.shift();
    if(!item||active!==s||!$('speak')?.checked){s.speaking=0;stopSilenceKeepalive(s);setMicMuted(s,false);
      // C-23 auto-resume: same direction can speak again immediately, no
      // stop/start. iOS may suspend the AudioContext while TTS plays.
      try{s.context?.resume();}catch{} s.pcm?.reset();s.audioZero=null;s.lastSpeechAt=now();s.warnedSilence=false;
      s.armedAt=now();s.lastNonZeroAt=now();s.speechSince=0;
      if(active===s&&s.ready)say(voiceMode?'朗读完，正在恢复收音…看电平条动了就可直接继续说，或点「换方向」让对方说。':listeningText(s));
      if(s.rebuildPending){const r=s.rebuildPending;s.rebuildPending=null;rebuildCapture(s,r);return;}
      verifyCapture(s);return;}
    const u=new SpeechSynthesisUtterance(item.text);u.lang={zh:'zh-CN',en:'en-US'}[s.target];
    const voice=pickVoice(u.lang);if(voice)u.voice=voice;
    else if(voices.length&&!s.voiceWarned){s.voiceWarned=true;
      say('⚠ 手机里没找到'+({zh:'中文',en:'英文'}[s.target])+'语音包，朗读可能没声音。请在手机设置里下载该语言语音，或先看文字。',true);}
    s.currentUtterance=u; // retain: Safari may GC unreferenced utterances mid-speech
    const gen=(s.speakGen=(s.speakGen||0)+1);
    clearTimeout(s.unmuteTimer);clearTimeout(s.speakFallback);
    s.speaking=1;s.pcm?.reset();startSilenceKeepalive(s); // track stays enabled; frames gated in pushGated
    say('朗读中，请稍等… / Reading aloud…');
    const rate={zh:190,en:65}[s.target]||90;
    const start=now(), est=Math.min(15000,Math.max(700,300+norm(item.text).length*rate));
    s.readout={text:item.text,src:item.src,until:start+est+3500};
    let finished=false;
    const done=(naturalEnd=true)=>{if(finished||s.speakGen!==gen)return;finished=true;clearTimeout(s.speakFallback);
      const delay=readoutResumeDelayMs({naturalEnd,startedAt:start,endedAt:now(),estMs:est});
      const unmuteAt=now()+delay;
      if(s.readout)s.readout.until=unmuteAt+2000; // C-24: shrink to actual end; estimate window swallowed sentence 2
      s.unmuteTimer=setTimeout(()=>{if(s.speakGen===gen&&active===s){try{s.context?.resume();}catch{}s.pcm?.reset();s.audioZero=null;next();}},delay);};
    s.speakFallback=setTimeout(()=>done(false),est+3000);
    // Never fail silently (C-19): if the utterance never starts or errors,
    // tell the user on screen instead of just advancing the queue.
    let started=false,startedAt=0;
    // C-25: failed readout (never started / ended impossibly fast = silent
    // on iOS) retries once after cancel+resume; still failing = loud alert
    // + replay button, never silent queue advance.
    const failReadout=()=>{
      if(finished||s.speakGen!==gen)return;
      if(item.retries<READOUT_MAX_RETRIES){item.retries++;
        try{speechSynthesis.cancel();speechSynthesis.resume();}catch{}
        finished=true;clearTimeout(s.speakFallback);
        say('朗读没出声，正在自动重念…');
        s.unmuteTimer=setTimeout(()=>{if(active===s){s.speakQueue.unshift(item);next();}},350);
        return;}
      s.lastReadout=item;showReplay(s);
      say('⚠ 朗读没出声：请检查手机侧边静音开关，并点「重念上一句」。',true);
      done();};
    const startWatch=setTimeout(()=>{if(!started&&s.speakGen===gen)failReadout();},2500);
    u.onstart=()=>{started=true;startedAt=now();clearTimeout(startWatch);};
    u.onend=()=>{clearTimeout(startWatch);
      if(readoutOutcome({started,startedAt,endedAt:now(),estMs:est})!=='ok')failReadout();
      else done();};
    u.onerror=e=>{clearTimeout(startWatch);
      if(e&&e.error&&(e.error==='interrupted'||e.error==='canceled'))done();
      else failReadout();};
    try{if(speechSynthesis.paused)speechSynthesis.resume();
      speechSynthesis.resume();speechSynthesis.speak(u);}
    catch{clearTimeout(startWatch);failReadout();}
  };
  next();
}
function showReplay(s){const b=$('replay');if(b)b.hidden=false;}
function hideReplay(){const b=$('replay');if(b)b.hidden=true;}
function onMessage(s,m){
  if(active!==s&&!(s.draining&&['final','translation','translation-failed','end'].includes(m.type)))return;
  if(m.type==='closed'){scheduleReconnect(s,m.reason||'provider_closed');return;}
  if(m.type==='ready'){
    s.ready=true;s.mock=m.mock===true;s.reconnector.reset();
    clearTimeout(s.rotateTimer);
    s.rotateTimer=setTimeout(()=>{if(active!==s||s.dead||!s.ready)return;
      s.ready=false;say('连接刷新中，正在自动重连…麦克风保持开启，请继续说话');
      if(s.socket){s.socket.onclose=null;s.socket.onerror=null;try{s.socket.close();}catch{}}
      s.reconnectTimer=setTimeout(()=>{s.reconnectTimer=null;connect(s);},1000);},ROTATE_MS);
    if(s.captureReady)clearTimeout(s.timer); // keep buffered frames: drained+replayed below (reconnect must not drop speech)
    // Replay audio captured while connecting, in order, before live frames.
    // audioZero backdated by buffered duration so latency stays honest.
    const frames=s.buffer?s.buffer.drain():[];
    if(frames.length&&s.socket?.readyState===WebSocket.OPEN){
      s.audioZero=now()-frames.length*100;
      for(const f of frames)s.socket.send(f);
    }else s.audioZero=null;
    say(listeningText(s));
  }else if(m.type==='end'&&m.id){if(s.ends.size>40)s.ends.clear();
    s.ends.set(m.id,{received:now(),end:(s.audioZero!==null&&Number.isFinite(m.audioEndMs))?s.audioZero+m.audioEndMs:null});}
  else if(m.type==='partial'&&!s.rows.has(m.id)){s.lastSpeechAt=now();s.warnedSilence=false;s.lastAsrAt=now();s.speechSince=0;
    if(!isEcho(s,m.text)){// only the first partial after a final marks speech start;
      // later partials of the same utterance must not roll mid-sentence
      if(s.awaitingSpeech){s.awaitingSpeech=false;maybeRollForPause(s,now());}
      renderPartial(s,capSegment(m.text));}}
  else if(m.type==='asr-failed'){preview.textContent='这句没识别出来，请再说一次。';}
  else if(m.type==='final'&&m.text&&!s.rows.has(m.id)){
    if(isEcho(s,m.text)){if(s.bubble)renderPartial(s,'');return;}
    if(/^[嗯啊呃哦唔][。！？.!?]?$/.test(m.text.trim())){if(s.bubble)renderPartial(s,'');return;} // single-char filler, no information
    s.lastSpeechAt=now();s.warnedSilence=false;s.lastAsrAt=now();s.speechSince=0;
    const clean=capSegment(m.text);
    // Same final repeated back-to-back (echo loop) adds nothing; skip it and
    // its translation row so the box cannot fill with copies.
    // Only suppress an exact repeat when readout echo is plausible; a fast
    // lecturer repeating a phrase on purpose must not lose the sentence.
    if(s.lastFinal&&norm(clean)===s.lastFinal&&($('speak')?.checked||voiceMode)){if(s.bubble)renderPartial(s,'');return;}
    s.lastFinal=norm(clean);
    // No partial preceded this final (rare): judge the pause at final time.
    if(s.awaitingSpeech){s.awaitingSpeech=false;maybeRollForPause(s,now());}
    s.lastFinalAt=now();s.awaitingSpeech=true;cancelPartial();
    // Roll to a fresh box before this one fills the screen; old boxes are
    // pruned automatically, the mic never stops and nobody clears by hand.
    if(isBoxFull({srcLen:s.srcText.length,dstLen:s.dstText.length,
        entryH:s.bubble?.entry.offsetHeight||0,viewH:lines.clientHeight}))
      rollBox(s);
    const bubble=ensureBubble(s);
    s.srcText=joinSegments(s.srcText,clean);bubble.srcText=s.srcText;
    renderHighlighted(bubble.text,s.srcText);
    s.pending=(s.pending||0)+1;bubble.pending=(bubble.pending||0)+1;renderDst(s);
    const at=now(), stamp=s.ends.get(m.id);
    s.timingBase=stamp?.end!=null?'音频结束估计 → 原文 '+fm(Math.max(0,at-stamp.end)):
      stamp?'收到 VAD → 原文 '+fm(at-stamp.received):'未收到可对齐的语音结束时间';
    if(s.mock)s.timingBase='本地模拟，不计真实延迟';
    bubble.timing.textContent=s.timingBase;
    const row={at,finished:false,src:clean,bubble};s.rows.set(m.id,row);
    if(s.rows.size>120)for(const[k,r]of s.rows){if(r.finished)s.rows.delete(k);if(s.rows.size<=80)break;}
    updateNumberBadge(s);
    if(active===s){pruneBoxes(s);scrollLatest(true);}
  }else if(m.type==='translation-partial'&&m.text){
    // Grey preview while the speaker is still talking; the confirmed
    // translation for this sentence replaces it (appendDst clears preview).
    if(s.rows.get(m.id)?.finished)return;
    ensureBubble(s);s.dstPreview=capSegment(normalizePunct(m.text,s.target,false));s.dstPreviewId=m.id;renderDst(s);scrollLatest();
  }else if(m.type==='translation'||m.type==='translation-failed'){
    const row=s.rows.get(m.id);if(!row||row.finished)return;
    row.finished=true;s.pending=Math.max(0,(s.pending||1)-1);
    if(row.bubble)row.bubble.pending=Math.max(0,(row.bubble.pending||1)-1);
    if(m.type==='translation')appendDst(s,capSegment(normalizePunct(m.text,s.target)),m.id,row.bubble);
    else appendDst(s,(row.src||'').length>200?'（这句太长，翻译未出，原文已折叠保留，下一句照常）':'（翻译暂不可用，已保留原文）',m.id,row.bubble);
    if(m.type==='translation'&&$('speak')?.checked&&window.speechSynthesis)
      enqueueSpeak(s,normalizePunct(m.text,s.target),row.src||'');
    if(!s.mock&&m.type==='translation'&&row.bubble)row.bubble.timing.textContent=(s.timingBase||'')+'；原文 → 译文 '+fm(now()-row.at);
    // Box filled by this translation: next sentence starts fresh.
    if(active===s&&s.bubble&&isBoxFull({srcLen:s.srcText.length,dstLen:s.dstText.length,
        entryH:s.bubble.entry.offsetHeight,viewH:lines.clientHeight}))rollBox(s);
    if(active===s){pruneBoxes(s);scrollLatest(true);}
  }
}
// C-24: capture setup is rebuildable. iOS speechSynthesis switches the audio
// session; afterwards the track/context may be silently dead (v22 claimed
// "listening" with zero audio). Health checks measure real callbacks+level
// and rebuild capture automatically; the WSS/ASR session stays up meanwhile
// (silence keepalive), so the user just keeps talking.
function setAudioSession(){
  // C-25: v23 set audioSession play-and-record type for capture; Ben's
  // readout then went silent (v22 was audible). That type routes output to
  // the earpiece/ducked while the mic is live. Leave the session on 'auto'
  // and let the capture health check + rebuild handle capture instead.
  try{if(navigator.audioSession)navigator.audioSession.type='auto';}catch{}
}
async function setupCapture(s,mic){
  const AC=window.AudioContext||window.webkitAudioContext;
  if(s.context&&s.context.state!=='closed'){try{await s.context.close();}catch{}}
  s.context=new AC();
  try{await s.context.resume();}catch{}
  s.stream=mic;
  mic.getTracks().forEach(t=>t.addEventListener('ended',()=>{if(active===s&&!s.rebuilding)rebuildCapture(s,'track-ended');},{once:true}));
  const pcm=new Pcm16(s.context.sampleRate,buffer=>{
    if(active!==s||s.speaking>0)return; // readout gate: discard, never buffer echo
    const pcm16=new Int16Array(buffer);const mu=new Uint8Array(pcm16.length);
    for(let i=0;i<pcm16.length;i++){let v=pcm16[i];const sign=v<0?0x80:0;if(v<0)v=-v;if(v>32635)v=32635;v+=0x84;let exp=7;for(let m=0x4000;!(v&m)&&exp>0;m>>=1)exp--;mu[i]=~(sign|(exp<<4)|((v>>(exp+3))&0x0f))&0xff;}
    const ws=s.socket;
    if(!s.ready||!ws||ws.readyState!==WebSocket.OPEN){s.buffer.push(mu.buffer);return;}
    if(ws.bufferedAmount>192_000){scheduleReconnect(s,'network_slow');return;}
    if(s.audioZero===null)s.audioZero=now()-100;
    ws.send(mu.buffer);
  });
  s.pcm=pcm;
  const pushGated=data=>{
    if(active!==s)return;
    const rms=levelRms(data);const t=now();
    s.lastCallbackAt=t;s.level=rms;
    if(rms>DEAD_LEVEL)s.lastNonZeroAt=t;
    showLevel(rms,s.speaking>0);
    if(s.speaking>0){pcm.reset();return;}
    if(rms>SPEECH_LEVEL){if(!s.speechSince)s.speechSince=t;}
    else if(s.speechSince&&t-s.speechSince>9000)s.speechSince=0;
    pcm.push(data);
  };
  s.input=s.context.createMediaStreamSource(mic);
  s.node=null;
  if(s.context.audioWorklet){
    try{
      await s.context.audioWorklet.addModule('worklet.mjs');
      if(active!==s)return false;
      s.node=new AudioWorkletNode(s.context,'mic-pcm-v3',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
      s.node.port.onmessage=e=>pushGated(e.data);
    }catch{if(active!==s)return false;}
  }
  if(!s.node){
    s.node=s.context.createScriptProcessor(2048,1,1);
    s.node.onaudioprocess=e=>{e.outputBuffer.getChannelData(0).fill(0);pushGated(e.inputBuffer.getChannelData(0));};
  }
  s.sink=s.context.createGain();s.sink.gain.value=0;
  s.input.connect(s.node);s.node.connect(s.sink);s.sink.connect(s.context.destination);
  s.captureReady=true;s.armedAt=now();s.lastCallbackAt=now();s.lastNonZeroAt=now();
  return true;
}
async function rebuildCapture(s,reason){
  if(active!==s||s.dead||s.rebuilding)return;
  // C-25: rebuilding capture (new getUserMedia/AudioContext) switches the
  // audio session and can kill a readout in flight. Defer until queue drains.
  if(s.speaking>0||(s.speakQueue&&s.speakQueue.length)){s.rebuildPending=reason;return;}
  s.rebuilding=true;s.rebuilds=(s.rebuilds||0)+1;
  say('麦克风收音中断，正在自动恢复…请稍等再说');
  startSilenceKeepaliveForce(s);
  try{
    try{s.input?.disconnect();s.node?.disconnect();s.sink?.disconnect();}catch{}
    s.stream?.getTracks().forEach(t=>t.stop());
    setAudioSession();
    const mic=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(active!==s){mic.getTracks().forEach(t=>t.stop());return;}
    const ok=await setupCapture(s,mic);
    if(active!==s||!ok)return;
    s.pcm?.reset();s.audioZero=null;s.speechSince=0;
    if(s.ready)say(voiceMode?'收音已恢复，正在听…可直接继续说，或点「换方向」让对方说。':listeningText(s));
  }catch(e){
    // iOS may demand a tap to reopen the mic. Say so loudly, rebuild on tap.
    say('⚠ 麦克风没收到声音。请点一下页面任意处恢复收音，再继续说。',true);
    const tap=()=>{document.removeEventListener('click',tap);if(active===s)rebuildCapture(s,'tap');};
    document.addEventListener('click',tap);
  }finally{s.rebuilding=false;if(!(s.speaking>0))stopSilenceKeepalive(s);}
}
// Silence keepalive also while rebuilding (not only during readout).
function startSilenceKeepaliveForce(s){
  if(s.silenceTimer)return;
  s.silenceTimer=setInterval(()=>{
    if(active===s&&(s.speaking>0||s.rebuilding)&&s.ready&&s.socket?.readyState===WebSocket.OPEN){
      try{s.socket.send(silenceFrame());}catch{}}
  },100);
}
// After readout, prove capture is alive before claiming listening.
function verifyCapture(s){
  setTimeout(()=>{
    if(active!==s||s.speaking>0||s.rebuilding)return;
    const track=s.stream?.getAudioTracks?.()[0];
    const verdict=captureVerdict({nowMs:now(),lastCallbackAt:s.lastCallbackAt||0,lastNonZeroAt:s.lastNonZeroAt||0,
      contextState:s.context?.state,trackMuted:!!track?.muted,trackEnded:track?.readyState==='ended',
      speaking:0,armedAt:s.armedAt||0});
    if(verdict==='rebuild')rebuildCapture(s,'post-readout');
    else if(s.ready)say(voiceMode?'朗读完，正在听…可直接继续说，或点「换方向」让对方说。':listeningText(s));
  },1400);
}
function healthTick(s){
  if(active!==s||s.dead||s.rebuilding||!s.captureReady)return;
  const track=s.stream?.getAudioTracks?.()[0];
  const verdict=captureVerdict({nowMs:now(),lastCallbackAt:s.lastCallbackAt||0,lastNonZeroAt:s.lastNonZeroAt||0,
    contextState:s.context?.state,trackMuted:!!track?.muted,trackEnded:track?.readyState==='ended',
    speaking:s.speaking||0,armedAt:s.armedAt||0});
  if(verdict==='rebuild'){rebuildCapture(s,'health');return;}
  if(asrSilentVerdict({nowMs:now(),speechSince:s.speechSince,lastAsrAt:s.lastAsrAt||0,ready:s.ready,speaking:s.speaking||0})){
    s.speechSince=0;s.lastAsrAt=now();
    scheduleReconnect(s,'asr_silent');
  }
}
async function startListening(){
  if(active||!token||!disclosed||!$('consent').checked)return;
  const AC=window.AudioContext||window.webkitAudioContext;
  if(!isSecureContext||!navigator.mediaDevices?.getUserMedia||!AC){say('请用 iPhone Safari 打开 HTTPS 邀请链接。');return;}
  setAudioSession();
  const s={lang,target,ready:false,captureReady:false,ends:new Map(),rows:new Map(),audioZero:null,buffer:new FrameBuffer(100),context:null,bubble:null,srcText:'',dstText:'',dstPreview:'',pending:0,timingBase:'',lastSpeechAt:now(),lastAsrAt:now(),speechSince:0,armedAt:now(),lastCallbackAt:now(),lastNonZeroAt:now(),level:0,warnedSilence:false,reconnector:new Reconnector(),gen:0};
  active=s;followLatest=true;update();say('连接中，请稍等…可先说话，首句不会丢');
  try{
    connect(s);
    const mic=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(active!==s){mic.getTracks().forEach(t=>t.stop());return;}
    const ok=await setupCapture(s,mic);
    if(active!==s||!ok)return;
    if(s.ready)clearTimeout(s.timer);s.buffer?.clear();
    s.healthTimer=setInterval(()=>healthTick(s),600);
    s.watchdog=setInterval(()=>{if(active!==s||!s.ready)return;
      if(now()-s.lastSpeechAt>60000&&!s.warnedSilence){s.warnedSilence=true;
        say('⚠ 已有 1 分钟没有收到字幕。若对方还在说话，可能是网络断了：请点「停麦」再点「开始」重连。',true);}},5000);
  }catch(e){if(active===s)stop(e.name==='NotAllowedError'?'未允许麦克风，没有上传声音':'无法开始，请重试');}
};
$('start').onclick=()=>{keepAwake();unlockTTS();startListening();}; // unlock synchronously in the tap (iOS)
// Interactive voice mode: readout on, big swap button for turn-taking.
// Subtitle mode keeps readout default OFF (echo risk, v13).
function setVoiceMode(on){
  if(on)unlockTTS(); // called from the mode button tap: unlock TTS in-gesture
  voiceMode=on;
  try{$('speak').checked=on;}catch{}
  if(!on){try{speechSynthesis.cancel();}catch{}
    if(active){active.speakQueue=[];active.speakGen=(active.speakGen||0)+1;stopSilenceKeepalive(active);active.speaking=0;active.readout=null;setMicMuted(active,false);}}
  say(on?'交互语音：选方向，点开始，说完一句译文会朗读；点「换方向」让对方说。建议戴一只耳机，朗读时听不到对方说话。'
        :(token?'字幕模式：选择语言，确认后点开始。':NO_TOKEN_MSG));
  update();
}
$('mode-voice').onclick=()=>setVoiceMode(true);
$('mode-subtitle').onclick=()=>setVoiceMode(false);
$('swap').onclick=async()=>{
  unlockTTS();
  const wasActive=!!active;
  stop('换方向中…');
  [lang,target]=swapDirection(lang,target);
  update();
  if(wasActive&&token&&disclosed&&$('consent').checked){
    say('现在听'+({zh:'中文',en:'英文'}[lang])+'，请对方说…');
    await startListening();
  }else say('方向已切换：'+DIR_LABEL[lang+'-'+target]+'，点开始');
};
say(token?'选择语言，确认后点开始。':NO_TOKEN_MSG);update();

$('privacy').textContent='我知道：开启后，麦克风声音会发到阿里云中国北京识别，文字会发到现有北京翻译服务。此网页不保存历史，服务商留存未核实。请先征得在场者同意，不使用敏感材料。';
disclosed=true;$('consent').disabled=false;update();
