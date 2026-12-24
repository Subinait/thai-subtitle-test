import {Pcm16} from './audio.mjs';
import {findNumbers,numberStatus} from './numbers.mjs?v=2026.12.24-31';
import {FrameBuffer} from './buffer.mjs?v=2026.12.24-31';
import {joinSegments,collapseRepeats,isRepetitive,capSegment,shouldStartNewParagraph} from './accumulate.mjs?v=2026.12.24-31';
import {Reconnector,ROTATE_MS} from './reconnect.mjs?v=2026.12.24-31';
import {swapDirection,readoutResumeDelayMs,silenceFrame,levelRms,DEAD_LEVEL,SPEECH_LEVEL,captureVerdict,asrSilentVerdict,readoutOutcome,READOUT_MAX_RETRIES,pttGate,pttFinalKeep} from './interactive.mjs?v=2026.12.24-31';
import {TurnMachine,pointerOutsideButton,criticalSlots,shortAnswerKind,PROCESSING_TIMEOUT_MS} from './turn.mjs?v=2026.12.24-31';
const $=id=>document.getElementById(id), status=$('status'), lines=$('lines'), preview=$('preview');
const invite=new URLSearchParams(location.hash.slice(1)).get('invite')||new URLSearchParams(location.search).get('invite');
let stored=null;try{stored=localStorage.getItem('inviteToken');}catch{}
const token=/^[A-Za-z0-9_-]{32,120}$/.test(invite||'')?invite:(/^[A-Za-z0-9_-]{32,120}$/.test(stored||'')?stored:null);
if(token)try{localStorage.setItem('inviteToken',token);}catch{}
const NO_TOKEN_MSG='图标缺少邀请码，请用 Ben 发的完整链接在 Safari 打开后重新添加图标';
// Keep invite in query (not hash) so Add to Home Screen captures it in the icon URL.
if(token){const q=new URLSearchParams(location.search);if(q.get('invite')!==token||location.hash){q.set('invite',token);history.replaceState(null,'',location.pathname+'?'+q.toString());}}
let lang='th', target='zh', active=null, disclosed=false, voiceMode=false, pttMode=false, pttHeld=false, uiMode='subtitle';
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
const listeningText=s=>s.mock?'仅本地功能模拟，不代表真实识别。':s.ptt?'🏥 一对一模式：按住大按钮说话，松开翻译。不按住不会听周围人。':'正在听'+({th:'泰语',zh:'中文',en:'英文'}[s.lang])+'…';
const DIR_LABEL={'th-zh':'泰语 → 中文','zh-th':'中文 → 泰语','th-en':'泰语 → 英文','en-th':'英文 → 泰语','zh-en':'中文 → 英文','en-zh':'英文 → 中文'};
// v31 Lily P0: explicit cancellable turn state machine (hospital PTT only).
const turn=new TurnMachine();
let turnTimeout=null,pendingConfirm=null,lastTranslation=null,turnGotTranslation=false,deferredSpeak=[];
const TURN_LABEL={idle:'状态：待命。按住大按钮说一句，松开翻译；滑出按钮或点取消=本轮作废。',
 recording:'状态：🔴 正在听…松开翻译，滑出按钮取消本轮。',
 processing:'状态：已停止，正在翻译…可点取消。',
 confirm:'状态：⚠ 关键信息待确认，核对原文和译文后点「确认朗读」。',
 playing:'状态：🔊 朗读中…可点取消，或按住按钮说下一句（会先停朗读）。',
 cancelled:'状态：本轮已取消，不翻译不朗读。按住大按钮重新说。',
 error:'状态：⚠ 本轮出错/超时，已取消。检查网络后按住大按钮重说。'};
function updateTurnUI(){
  const el=$('turn-state');if(el)el.textContent=TURN_LABEL[turn.state]||'';
  const c=$('ptt-cancel');if(c)c.disabled=!turn.busy;
  const r=$('ptt-replay');if(r)r.disabled=!lastTranslation||turn.state==='recording'||turn.state==='processing';
}
function stopTTS(s){
  try{speechSynthesis.cancel();}catch{}
  if(s){s.speakQueue=[];s.speakGen=(s.speakGen||0)+1;s.speaking=0;s.readout=null;
    clearTimeout(s.unmuteTimer);clearTimeout(s.speakFallback);stopSilenceKeepalive(s);setMicMuted(s,false);}
}
function hideConfirm(){pendingConfirm=null;const c=$('confirm-card');if(c)c.hidden=true;}
function cancelTurn(message,error=false){
  if(!pttMode)return;
  pttHeld=false;clearInterval(pttFlushTimer);clearTimeout(turnTimeout);
  hideConfirm();deferredSpeak=[];stopTTS(active);
  if(error)turn.fail();else turn.cancel();
  const b=$('ptt');b.classList.remove('held');b.textContent='🎙 按住说话';
  say(message,error);updateTurnUI();
}
function showConfirm(src,dst,slots,turnId){
  pendingConfirm={src,dst,turnId};
  $('confirm-title').textContent='⚠ 关键信息（'+slots.join('、')+'），请核对后再朗读';
  $('confirm-dir').textContent=DIR_LABEL[lang+'-'+target]||'';
  $('confirm-src').textContent='原文：'+src;
  $('confirm-dst').textContent='译文：'+dst;
  $('confirm-card').hidden=false;
  turn.toConfirm(turnId);updateTurnUI();
  say('⚠ 关键信息：请核对屏幕原文和译文，确认无误点「确认朗读」。',true);
}
function update(){
  $('start').disabled=!token||!disclosed||!$('consent').checked||!!active;$('stop').disabled=!active;
for(const l of ['th-zh','zh-th','th-en','en-th','zh-en','en-zh'])$(l).setAttribute('aria-pressed',String(l===lang+'-'+target));
  // While listening, fold controls into a compact bar so subtitles fill the screen.
  document.body.classList.toggle('listening',!!active);
  $('compact').hidden=!active;
  $('compact-dir').textContent=DIR_LABEL[lang+'-'+target]||'';
  $('mode-subtitle').setAttribute('aria-pressed',String(uiMode==='subtitle'));
  $('mode-voice').setAttribute('aria-pressed',String(uiMode==='voice'));
  $('mode-ptt').setAttribute('aria-pressed',String(pttMode));
  $('ptt-row').hidden=!pttMode;
  $('ptt').disabled=!token||!disclosed||!$('consent').checked;
  $('swap-row').hidden=!voiceMode;
  document.body.classList.toggle('voice',voiceMode);
  document.body.classList.toggle('ptt',pttMode);
  updateTurnUI();
}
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
    s.pending=0;s.dstPreview='';appendDst(s,'（连接中断，上一句译文未出，原文已保留）');}
  say('连接中断，正在自动重连…（第 '+s.reconnector.attempts+' 次）麦克风保持开启，请继续说话');
  s.reconnectTimer=setTimeout(()=>{s.reconnectTimer=null;connect(s);},delay);
}
function connect(s){
  if(active!==s||s.dead)return;
  const gen=++s.gen;s.ready=false;
  const ws=new WebSocket('wss://thai-suath-test-lftehsjtoz.cn-beijing.fcapp.run/stream');s.socket=ws;
  ws.onopen=()=>{if(active===s&&s.gen===gen)ws.send(JSON.stringify({type:'start',invite:token,consent:true,language:s.lang,target:s.target,glossary:s.ptt?'med1':undefined}));};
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
    followTimer=setTimeout(()=>{followLatest=true;scrollLatest(true);},6000);}},{passive:true});
function scrollLatest(force=false){if(!force&&!followLatest)return;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{programmaticScroll=true;
    lines.scrollTop=lines.scrollHeight;
    requestAnimationFrame(()=>{programmaticScroll=false;});}));}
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
function stop(message='已停麦 / หยุดแล้ว',alert=false){
  const s=active;active=null;preview.textContent='';
  if(pttMode){pttHeld=false;clearInterval(pttFlushTimer);clearTimeout(turnTimeout);hideConfirm();deferredSpeak=[];turn.cancel();turn.state='idle';updateTurnUI();}
  if(s){s.dead=true;clearTimeout(s.reconnectTimer);clearTimeout(s.rotateTimer);}
  try{speechSynthesis.cancel();}catch{}
  if(s){
    clearTimeout(s.timer);clearInterval(s.watchdog);clearInterval(s.healthTimer);stopSilenceKeepalive(s);s.buffer?.clear();clearTimeout(s.unmuteTimer);clearTimeout(s.speakFallback);s.speaking=0;s.speakQueue=[];s.readout=null;setMicMuted(s,false);
    if(s.socket){s.socket.onclose=null;
      if(s.socket.readyState===WebSocket.OPEN)s.socket.send('{"type":"stop"}');}
    try{s.input?.disconnect();s.node?.disconnect();s.sink?.disconnect();}catch{}
    s.stream?.getTracks().forEach(t=>t.stop());
    s.context?.close().catch(()=>{});
    setTimeout(()=>{let lost=false;for(const row of s.rows.values())if(!row.finished){row.finished=true;lost=true;}if(lost&&s.bubble){s.pending=0;appendDst(s,'（部分翻译暂不可用，已保留原文）');}try{s.socket?.close();}catch{}},5000);
  }
  say(message,alert);update();
}
for(const l of ['th-zh','zh-th','th-en','en-th','zh-en','en-zh'])$(l).onclick=()=>{const[a,b]=l.split('-');if(lang!==a||target!==b){stop();lang=a;target=b;say(token?'方向已切换，点开始':NO_TOKEN_MSG);update();}};
$('consent').onchange=()=>{if(!$('consent').checked&&active)stop();update();};
$('speak').onchange=()=>{if($('speak').checked)unlockTTS();
  if(!$('speak').checked){try{speechSynthesis.cancel();}catch{}
  if(active){active.speakQueue=[];active.speakGen=(active.speakGen||0)+1;stopSilenceKeepalive(active);clearTimeout(active.unmuteTimer);clearTimeout(active.speakFallback);active.speaking=0;active.readout=null;active.audioZero=null;active.pcm?.reset();setMicMuted(active,false);if(active.ready)say(listeningText(active));}}};
$('replay').onclick=()=>{unlockTTS();hideReplay();
  if(active&&active.lastReadout){const it=active.lastReadout;active.lastReadout=null;
    enqueueSpeak(active,it.text,it.src);}};
$('stop').onclick=()=>stop();$('compact-stop').onclick=()=>stop();
$('ptt-clear').onclick=()=>$('clear').click();
$('clear').onclick=()=>{lines.innerHTML='';preview.textContent='';if(active){active.bubble=null;active.srcText='';active.dstText='';active.dstPreview='';active.pending=0;}};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&active)stop('页面已离开前台，麦克风已关闭，本轮已取消');});
window.addEventListener('pagehide',()=>{if(active)stop();});
window.addEventListener('blur',()=>{if(pttMode&&turn.busy)cancelTurn('窗口失去焦点，本轮已取消，不自动恢复。按住大按钮重新说。');});
window.addEventListener('offline',()=>{if(pttMode&&turn.busy)cancelTurn('⚠ 网络已断开，本轮已取消。恢复网络后按住大按钮重说。',true);
  else if(pttMode)say('⚠ 网络已断开，请检查网络。',true);});
window.addEventListener('online',()=>{if(pttMode&&!turn.busy)say('网络已恢复。按住大按钮说一句，松开翻译。');});
const errors={invite_required:'邀请不正确或已失效',limit_reached:'额度已用完，请联系 Ben 加额度后再刷新页面 / โควตาหมดแล้ว โปรดติดต่อ Ben แล้วรีเฟรชหน้า',session_limit:'本次测试已到时间上限',provider_unavailable:'云端识别暂不可用',provider_timeout:'云端识别连接超时',provider_error:'云端识别返回错误',provider_closed:'云端识别连接断开',network_slow:'网络拥堵，已停麦'};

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
function updateNumberBadge(s){
  let st=numberStatus(s.srcText,s.dstText||null);
  if(st==='mismatch'&&s.pending>0)st='check'; // translations still arriving; not yet a verdict
  const row=s.bubble;
  if(st==='none'){row.badge.hidden=true;return;}
  row.badge.hidden=false;
  row.badge.className='num-badge '+(st==='mismatch'?'num-danger':'num-warn');
  row.badge.textContent=st==='mismatch'?'⚠ 数字不一致，请确认 / ตัวเลขไม่ตรงกัน โปรดยืนยัน':'数字请核对 / โปรดตรวจตัวเลข';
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
  while(lines.children.length>30&&lines.firstElementChild!==entry)lines.firstElementChild.remove();
  s.bubble={entry,badge,text,translation,timing};
  return s.bubble;
}
// Roll to a fresh box; old box stays above for re-reading. Used by the
// screen-full rule and the pause rule (C-22: resume after >6s = new paragraph).
function rollBox(s){s.bubble=null;s.srcText='';s.dstText='';s.dstPreview='';s.dstPreviewId=null;}
function maybeRollForPause(s,speechStartAt){
  if(shouldStartNewParagraph({hasContent:!!(s.bubble&&s.srcText),lastFinalAt:s.lastFinalAt,speechStartAt,pending:s.pending||0}))
    rollBox(s);
}
// Translation area = confirmed translations + grey preview of the sentence
// still being spoken (backend translation-partial, v16) + pending indicator.
// Preview is display-only: never spoken, never counted for number badge.
function renderDst(s){
  if(!s.bubble)return;
  const el=s.bubble.translation;
  renderHighlighted(el,s.dstText);
  const sep=s.dstText&&!/\s$/.test(s.dstText)&&s.target==='en'?' ':'';
  if(s.dstPreview){const span=document.createElement('span');span.className='partial-live';
    span.textContent=sep+s.dstPreview;el.append(span);}
  else if(s.pending>0){const span=document.createElement('span');span.className='partial-live';
    span.textContent=sep+'正在翻译…';el.append(span);}
  else if(!s.dstText)el.textContent='正在翻译…';
}
function appendDst(s,seg,id){
  s.dstText=joinSegments(s.dstText,seg);
  if(!id||s.dstPreviewId===id){s.dstPreview='';s.dstPreviewId=null;}
  renderDst(s);
  updateNumberBadge(s);
}
// Live partial inside the bubble (grey, like dictation): words grow while
// speaking; final replaces it via accumulated srcText.
function renderPartial(s,text){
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
function enqueueSpeak(s,text,src,turnId){
  (s.speakQueue=s.speakQueue||[]).push({text,src,retries:0,turnId});
  if(s.speaking>0)return;
  const next=()=>{
    let item=s.speakQueue?.shift();
    while(item&&s.ptt&&item.turnId!==undefined&&item.turnId!==turn.turnId)item=s.speakQueue?.shift(); // stale turn: never speak
    if(item&&s.ptt){turn.toPlaying(item.turnId);updateTurnUI();}
    if(!item||active!==s||!$('speak')?.checked){s.speaking=0;stopSilenceKeepalive(s);setMicMuted(s,false);
      // C-23 auto-resume: same direction can speak again immediately, no
      // stop/start. iOS may suspend the AudioContext while TTS plays.
      try{s.context?.resume();}catch{} s.pcm?.reset();s.audioZero=null;s.lastSpeechAt=now();s.warnedSilence=false;
      s.armedAt=now();s.lastNonZeroAt=now();s.speechSince=0;
      if(s.ptt&&turn.state==='playing'){turn.toIdle();updateTurnUI();}
      if(active===s&&s.ready)say(s.ptt?'朗读完。按住大按钮说下一句，或点「换方向」让对方说。':voiceMode?'朗读完，正在恢复收音…看电平条动了就可直接继续说，或点「换方向」让对方说。':listeningText(s));
      if(s.rebuildPending){const r=s.rebuildPending;s.rebuildPending=null;rebuildCapture(s,r);return;}
      verifyCapture(s);return;}
    const u=new SpeechSynthesisUtterance(item.text);u.lang={zh:'zh-CN',th:'th-TH',en:'en-US'}[s.target];
    const voice=pickVoice(u.lang);if(voice)u.voice=voice;
    else if(voices.length&&!s.voiceWarned){s.voiceWarned=true;
      say('⚠ 手机里没找到'+({th:'泰语',zh:'中文',en:'英文'}[s.target])+'语音包，朗读可能没声音。请在手机设置里下载该语言语音，或先看文字。',true);}
    s.currentUtterance=u; // retain: Safari may GC unreferenced utterances mid-speech
    const gen=(s.speakGen=(s.speakGen||0)+1);
    clearTimeout(s.unmuteTimer);clearTimeout(s.speakFallback);
    s.speaking=1;s.pcm?.reset();startSilenceKeepalive(s); // track stays enabled; frames gated in pushGated
    say('朗读中，请稍等… / กำลังอ่าน…');
    const rate={th:80,zh:190,en:65}[s.target]||90;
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
  if(active!==s)return;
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
  else if(m.type==='partial'&&!s.rows.has(m.id)){if(s.ptt&&!pttHeld)return;s.lastSpeechAt=now();s.warnedSilence=false;s.lastAsrAt=now();s.speechSince=0;
    if(!isEcho(s,m.text)){// only the first partial after a final marks speech start;
      // later partials of the same utterance must not roll mid-sentence
      if(s.awaitingSpeech){s.awaitingSpeech=false;maybeRollForPause(s,now());}
      renderPartial(s,capSegment(m.text));}}
  else if(m.type==='asr-failed'){preview.textContent='这句没识别出来，请再说一次。';}
  else if(m.type==='final'&&m.text&&!s.rows.has(m.id)){
    if(isEcho(s,m.text)){if(s.bubble)renderPartial(s,'');return;}
    if(/^[嗯啊呃哦唔][。！？.!?]?$/.test(m.text.trim())){if(s.bubble)renderPartial(s,'');return;} // single-char filler, no information
    if(s.ptt){
      if(shortAnswerKind(m.text)==='hesitation'){if(s.bubble)renderPartial(s,'');return;} // hesitation never becomes yes
      if(!turn.acceptFinal(turn.turnId))return; // cancelled/stale turn final: drop, no cross-turn bleed
      clearInterval(pttFlushTimer); // endpoint reached; stop silence flush
    }
    s.lastSpeechAt=now();s.warnedSilence=false;s.lastAsrAt=now();s.speechSince=0;
    const clean=capSegment(m.text);
    if(s.ptt&&!pttFinalKeep(clean)){if(s.bubble)renderPartial(s,'');return;} // C-30: crowd fragments dropped
    // Same final repeated back-to-back (echo loop) adds nothing; skip it and
    // its translation row so the box cannot fill with copies.
    if(s.lastFinal&&norm(clean)===s.lastFinal){if(s.bubble)renderPartial(s,'');return;}
    s.lastFinal=norm(clean);
    // No partial preceded this final (rare): judge the pause at final time.
    if(s.awaitingSpeech){s.awaitingSpeech=false;maybeRollForPause(s,now());}
    s.lastFinalAt=now();s.awaitingSpeech=true;
    // Roll to a fresh box at ~one screen (300 chars or 60% viewport height),
    if(s.srcText.length>300||s.dstText.length>300||
       (s.bubble&&s.bubble.entry.offsetHeight>lines.clientHeight*0.6&&s.srcText.length>80))
      rollBox(s);
    const bubble=ensureBubble(s);
    s.srcText=joinSegments(s.srcText,clean);
    renderHighlighted(bubble.text,s.srcText);
    s.pending=(s.pending||0)+1;renderDst(s);
    const at=now(), stamp=s.ends.get(m.id);
    s.timingBase=stamp?.end!=null?'音频结束估计 → 原文 '+fm(Math.max(0,at-stamp.end)):
      stamp?'收到 VAD → 原文 '+fm(at-stamp.received):'未收到可对齐的语音结束时间';
    if(s.mock)s.timingBase='本地模拟，不计真实延迟';
    bubble.timing.textContent=s.timingBase;
    const row={at,finished:false,src:clean,turnId:s.ptt?turn.turnId:undefined};s.rows.set(m.id,row);updateNumberBadge(s);
    scrollLatest(true);
  }else if(m.type==='translation-partial'&&m.text){if(s.ptt)return; // C-30: no grey preview spam in hospital mode
    // Grey preview while the speaker is still talking; the confirmed
    // translation for this sentence replaces it (appendDst clears preview).
    if(s.rows.get(m.id)?.finished)return;
    ensureBubble(s);s.dstPreview=capSegment(m.text);s.dstPreviewId=m.id;renderDst(s);scrollLatest();
  }else if(m.type==='translation'||m.type==='translation-failed'){
    const row=s.rows.get(m.id);if(!row||row.finished)return;
    if(s.ptt&&!turn.acceptTranslation(row.turnId)){row.finished=true;s.pending=Math.max(0,(s.pending||1)-1);return;} // stale/cancelled turn
    row.finished=true;s.pending=Math.max(0,(s.pending||1)-1);
    if(m.type==='translation')appendDst(s,capSegment(m.text),m.id);
    else{appendDst(s,(row.src||'').length>200?'（这句太长，翻译未出，原文已折叠保留，下一句照常）':'（翻译暂不可用，已保留原文）');
      if(s.ptt){clearTimeout(turnTimeout);turn.fail();updateTurnUI();
        say('⚠ 这句翻译失败，已保留原文。按住大按钮重说一句短的。',true);}}
    if(m.type==='translation'&&s.ptt){
      turnGotTranslation=true;clearTimeout(turnTimeout);
      lastTranslation={text:m.text,src:row.src||''};updateTurnUI();
      const slots=criticalSlots((row.src||'')+' '+m.text);
      const kind=shortAnswerKind(row.src||'');
      if(kind==='yes'||kind==='no')slots.push('是非回答');
      if($('speak')?.checked&&window.speechSynthesis){
        if(slots.length)showConfirm(row.src||'',m.text,slots,row.turnId); // fail-closed: no auto-read
        else if(pttHeld)deferredSpeak.push({text:m.text,src:row.src||'',turnId:row.turnId});
        else enqueueSpeak(s,m.text,row.src||'',row.turnId);
      }else if(turn.state==='processing'){turn.toIdle(row.turnId);updateTurnUI();}
    }else if(m.type==='translation'&&$('speak')?.checked&&window.speechSynthesis)
      enqueueSpeak(s,m.text,row.src||'');
    if(!s.mock&&m.type==='translation'&&s.bubble)s.bubble.timing.textContent=(s.timingBase||'')+'；原文 → 译文 '+fm(now()-row.at);
    scrollLatest(true);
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
    if(active!==s||s.speaking>0)return;
    if(s.ptt&&!pttHeld)return; // C-30: not held = nothing buffered or sent // readout gate: discard, never buffer echo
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
    if(s.ptt){
      if(!pttHeld){pcm.reset();return;} // C-30: crowd/ambient never leaves the phone
      const g=pttGate(rms,s.lastLoudAt||0,t); // RMS 0.015 uncalibrated: no real-device A/B evidence yet, retained
      if(g.loud)s.lastLoudAt=t;
      if(!g.pass){pcm.push(new Float32Array(data.length));return;} // silence keeps ASR timing, drops room noise
    }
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
  if(s.ptt&&!pttHeld)return; // idle by design in hospital mode, not a dead mic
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
  const s={lang,target,ptt:pttMode,lastLoudAt:0,ready:false,captureReady:false,ends:new Map(),rows:new Map(),audioZero:null,buffer:new FrameBuffer(100),context:null,bubble:null,srcText:'',dstText:'',dstPreview:'',pending:0,timingBase:'',lastSpeechAt:now(),lastAsrAt:now(),speechSince:0,armedAt:now(),lastCallbackAt:now(),lastNonZeroAt:now(),level:0,warnedSilence:false,reconnector:new Reconnector(),gen:0};
  active=s;followLatest=true;update();say('连接中，请稍等…可先说话，首句不会丢');
  try{
    connect(s);
    const mic=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if(active!==s){mic.getTracks().forEach(t=>t.stop());return;}
    const ok=await setupCapture(s,mic);
    if(active!==s||!ok)return;
    if(s.ready)clearTimeout(s.timer);s.buffer?.clear();
    s.healthTimer=setInterval(()=>healthTick(s),600);
    s.watchdog=setInterval(()=>{if(active!==s||!s.ready||s.ptt)return;
      if(now()-s.lastSpeechAt>60000&&!s.warnedSilence){s.warnedSilence=true;
        say('⚠ 已有 1 分钟没有收到字幕。若对方还在说话，可能是网络断了：请点「停麦」再点「开始」重连。',true);}},5000);
  }catch(e){if(active===s)stop(e.name==='NotAllowedError'?'未允许麦克风，没有上传声音':'无法开始，请重试');}
};
$('start').onclick=()=>{unlockTTS();startListening();}; // unlock synchronously in the tap (iOS)
// Interactive voice mode: readout on, big swap button for turn-taking.
// Subtitle mode keeps readout default OFF (echo risk, v13).
function setMode(mode,fromTap=true){
  uiMode=mode;pttMode=mode==='ptt';voiceMode=mode!=='subtitle';
  try{localStorage.setItem('uiMode',mode);}catch{}
  if(voiceMode&&fromTap)unlockTTS(); // unlock TTS inside the tap gesture (iOS)
  try{$('speak').checked=voiceMode;}catch{}
  if(mode==='subtitle'){try{speechSynthesis.cancel();}catch{}
    if(active){active.speakQueue=[];active.speakGen=(active.speakGen||0)+1;stopSilenceKeepalive(active);active.speaking=0;active.readout=null;setMicMuted(active,false);}}
  if(active&&active.ptt!==pttMode)stop('模式已切换，麦克风已关闭。');
  say(mode==='ptt'?'🏥 一对一·医院模式：选好方向，勾选同意，然后按住大按钮说一句，松开就翻译朗读。不按住，不会听周围人说话。'
      :mode==='voice'?'交互语音：选方向，点开始，说完一句译文会朗读；点「换方向」让对方说。建议戴一只耳机，朗读时听不到对方说话。'
        :(token?'字幕模式：选择语言，确认后点开始。':NO_TOKEN_MSG));
  update();
}
$('mode-voice').onclick=()=>setMode('voice');
$('mode-subtitle').onclick=()=>setMode('subtitle');
$('mode-ptt').onclick=()=>setMode('ptt');
// C-30 push-to-talk: hold = only my sentence is sent; release = silence flush
// so the cloud VAD finals the sentence, then translation + readout (mic gated).
let pttFlushTimer=null;
function pttPress(e){
  e.preventDefault();unlockTTS();
  if(!token){say(NO_TOKEN_MSG,true);return;}
  if(!disclosed||!$('consent').checked){say('请先勾选上面的同意框，再按住说话。',true);return;}
  if(active&&active.speaking>0)stopTTS(active); // record/readout mutex: TTS truly stopped first
  clearInterval(pttFlushTimer);clearTimeout(turnTimeout);hideConfirm();deferredSpeak=[];
  turn.begin();turnGotTranslation=false;pttHeld=true;updateTurnUI();
  const b=$('ptt');b.classList.add('held');b.textContent='🔴 正在听…松开翻译，滑出取消';
  try{b.setPointerCapture(e.pointerId);}catch{}
  if(!active)startListening();
  say('正在听'+({th:'泰语',zh:'中文',en:'英文'}[lang])+'…说完松开按钮；滑出按钮=取消本轮。');
}
function pttRelease(){
  if(!pttHeld)return;pttHeld=false;
  const b=$('ptt');b.classList.remove('held');b.textContent='🎙 按住说话';
  const s=active;if(!s||!s.ptt){turn.toIdle();updateTurnUI();return;}
  const id=turn.turnId;
  if(pendingConfirm&&pendingConfirm.turnId===id){updateTurnUI();return;} // confirm card already up
  turn.release(id);updateTurnUI();
  say('已停止，正在翻译…');
  for(const d of deferredSpeak)enqueueSpeak(s,d.text,d.src,d.turnId);
  deferredSpeak=[];
  // Endpoint: cloud ASR is server-VAD finalled; current protocol wrapper
  // exposes no explicit commit/final call, so silence flush remains.
  // 2.2s retained: no live A/B evidence yet to shorten safely (v31 note);
  // flush stops early when the final arrives (onMessage).
  let n=0;clearInterval(pttFlushTimer);
  pttFlushTimer=setInterval(()=>{
    n++;
    if(active===s&&s.ready&&s.socket?.readyState===WebSocket.OPEN){try{s.socket.send(silenceFrame());}catch{}}
    if(n>=22)clearInterval(pttFlushTimer);
  },100);
  clearTimeout(turnTimeout);
  turnTimeout=setTimeout(()=>{
    if(turn.turnId===id&&turn.state==='processing'&&!turnGotTranslation)
      cancelTurn('⚠ 超过8秒没出译文，本轮已取消。请检查网络，按住大按钮重说一句短的。',true);
  },PROCESSING_TIMEOUT_MS);
}
function pttCancel(reason){
  if(!turn.busy&&!pttHeld)return;
  cancelTurn(reason||'本轮已取消，不翻译不朗读。按住大按钮重新说。');
}
$('ptt').addEventListener('pointerdown',pttPress);
$('ptt').addEventListener('pointerup',pttRelease);
$('ptt').addEventListener('pointercancel',()=>pttCancel('触摸被系统打断，本轮已取消。按住大按钮重新说。'));
$('ptt').addEventListener('pointermove',e=>{
  if(!pttHeld)return;
  if(pointerOutsideButton(e.clientX,e.clientY,$('ptt').getBoundingClientRect()))
    pttCancel('手指滑出按钮，本轮已取消，不翻译。按住大按钮重新说。');
});
$('ptt').addEventListener('contextmenu',e=>e.preventDefault());
$('ptt-cancel').onclick=()=>pttCancel();
$('ptt-replay').onclick=()=>{
  if(!lastTranslation)return;unlockTTS();
  if(!active){say('先按住大按钮说一句，连接后才能回放。',true);return;}
  stopTTS(active);hideConfirm();
  const id=turn.begin();turn.release(id);
  enqueueSpeak(active,lastTranslation.text,lastTranslation.src,id);
};
$('confirm-yes').onclick=()=>{
  if(!pendingConfirm||!active)return;unlockTTS();
  const c=pendingConfirm;hideConfirm();
  enqueueSpeak(active,c.dst,c.src,c.turnId);
};
$('confirm-no').onclick=()=>{
  if(!pendingConfirm)return;const id=pendingConfirm.turnId;hideConfirm();
  turn.toIdle(id);updateTurnUI();
  say('已取消朗读，译文保留在屏幕上。按住大按钮说下一句，或点「换方向」。');
};
$('swap').onclick=async()=>{
  unlockTTS();if(pttMode&&turn.busy)cancelTurn('换方向，本轮已取消。');pttHeld=false;
  const wasActive=!!active;
  stop('换方向中…');
  [lang,target]=swapDirection(lang,target);
  update();
  if(pttMode){say('已换方向：'+DIR_LABEL[lang+'-'+target]+'。把手机给对方，按住大按钮让对方说，松开翻译。');return;}
  if(wasActive&&token&&disclosed&&$('consent').checked){
    say('现在听'+({th:'泰语',zh:'中文',en:'英文'}[lang])+'，请对方说…');
    await startListening();
  }else say('方向已切换：'+DIR_LABEL[lang+'-'+target]+'，点开始');
};
// Restore last mode (hospital mode must survive reopening the icon).
try{const m=localStorage.getItem('uiMode');if(m==='ptt'||m==='voice')setMode(m,false);}catch{}
if(uiMode==='subtitle')say(token?'选择语言，确认后点开始。':NO_TOKEN_MSG);update();

$('privacy').textContent='我知道：开启后，麦克风声音会发到阿里云中国北京识别，文字会发到现有北京翻译服务。此网页不保存历史，服务商留存未核实。请先征得在场者同意，不使用敏感材料。';
disclosed=true;$('consent').disabled=false;update();
