import {Pcm16} from './audio.mjs';
const $=id=>document.getElementById(id), status=$('status'), lines=$('lines'), preview=$('preview');
const invite=new URLSearchParams(location.hash.slice(1)).get('invite');
const token=/^[A-Za-z0-9_-]{32,120}$/.test(invite||'')?invite:null;
if(location.hash)history.replaceState(null,'',location.pathname+location.search);
let lang='th', active=null, disclosed=false;
const now=()=>performance.now();
const fm=x=>(x/1000).toFixed(2)+' s';
function say(s){status.textContent=s;}
function update(){
  $('start').disabled=!token||!disclosed||!$('consent').checked||!!active;$('stop').disabled=!active;
  for(const l of ['th','zh'])$(l).setAttribute('aria-pressed',String(l===lang));
}
function stop(message='已停麦 / หยุดแล้ว'){
  const s=active;active=null;preview.textContent='';
  if(s){
    clearTimeout(s.timer);
    if(s.socket){s.socket.onclose=null;
      if(s.socket.readyState===WebSocket.OPEN)s.socket.send('{"type":"stop"}');}
    try{s.input?.disconnect();s.node?.disconnect();}catch{}
    s.stream?.getTracks().forEach(t=>t.stop());
    s.context?.close().catch(()=>{});
    setTimeout(()=>{for(const row of s.rows.values())if(!row.finished)row.translation.textContent='翻译暂不可用，已保留原文';try{s.socket?.close();}catch{}},5000);
  }
  say(message);update();
}
for(const l of ['th','zh'])$(l).onclick=()=>{if(lang!==l){stop();lang=l;say('方向已切换，点开始');update();}};
$('consent').onchange=()=>{if(!$('consent').checked&&active)stop();update();};
$('stop').onclick=()=>stop();
document.addEventListener('visibilitychange',()=>{if(document.hidden&&active)stop('页面已离开前台，麦克风已关闭');});
window.addEventListener('pagehide',()=>{if(active)stop();});
const errors={invite_required:'邀请不正确或已失效',limit_reached:'额度已用完，请联系 Ben 加额度后再刷新页面 / โควตาหมดแล้ว โปรดติดต่อ Ben แล้วรีเฟรชหน้า',session_limit:'本次测试已到时间上限',provider_unavailable:'云端识别暂不可用',provider_timeout:'云端识别连接超时',provider_error:'云端识别返回错误',provider_closed:'云端识别连接断开',network_slow:'网络拥堵，已停麦'};
function onMessage(s,m){
  if(active!==s)return;
  if(m.type==='closed'){stop((errors[m.reason]||'连接已结束')+'，麦克风已关闭');return;}
  if(m.type==='ready'){
    s.ready=true;s.mock=m.mock===true;s.audioZero=null;
    if(s.captureReady)clearTimeout(s.timer);
    say(s.mock?'仅本地功能模拟，不代表真实识别。':s.lang==='th'?'正在听泰语…':'正在听中文…');
  }else if(m.type==='end'&&m.id){if(s.ends.size>40)s.ends.clear();
    s.ends.set(m.id,{received:now(),end:(s.audioZero!==null&&Number.isFinite(m.audioEndMs))?s.audioZero+m.audioEndMs:null});}
  else if(m.type==='partial'&&!s.rows.has(m.id)){preview.lang=s.lang;preview.textContent=m.text;}
  else if(m.type==='asr-failed'){preview.textContent='这句没识别出来，请再说一次。';}
  else if(m.type==='final'&&m.text&&!s.rows.has(m.id)){
    preview.textContent='';
    const entry=document.createElement('article');
    const text=document.createElement('p');text.lang=s.lang;text.textContent=m.text;
    const translation=document.createElement('p');translation.className='translated';translation.lang=s.lang==='th'?'zh':'th';
    translation.textContent='正在翻译…';
    const timing=document.createElement('p');timing.className='timing';
    const at=now(), stamp=s.ends.get(m.id);
    timing.textContent=stamp?.end!=null?'音频结束估计 → 原文 '+fm(Math.max(0,at-stamp.end)):
      stamp?'收到 VAD → 原文 '+fm(at-stamp.received):'未收到可对齐的语音结束时间';
    if(s.mock)timing.textContent='本地模拟，不计真实延迟';
    entry.append(text,translation,timing);lines.prepend(entry);
    s.rows.set(m.id,{translation,timing,at,finished:false});
    while(lines.children.length>30)lines.lastElementChild.remove();
  }else if(m.type==='translation'||m.type==='translation-failed'){
    const row=s.rows.get(m.id);if(!row)return;
    row.finished=true;row.translation.textContent=m.type==='translation'?m.text:'翻译暂不可用，已保留原文';
    if(!s.mock&&m.type==='translation')row.timing.textContent+='；原文 → 译文 '+fm(now()-row.at);
  }
}
$('start').onclick=async()=>{
  if(active||!token||!disclosed||!$('consent').checked)return;
  const AC=window.AudioContext||window.webkitAudioContext;
  if(!isSecureContext||!navigator.mediaDevices?.getUserMedia||!AC){say('请用 iPhone Safari 打开 HTTPS 邀请链接。');return;}
  const s={lang,ready:false,captureReady:false,ends:new Map(),rows:new Map(),audioZero:null,context:new AC()};
  active=s;update();say('准备麦克风和云端连接…');
  try{
    const resume=s.context.resume();resume.catch(()=>{});
    const mic=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:false,noiseSuppression:true,autoGainControl:true}});
    if(active!==s){mic.getTracks().forEach(t=>t.stop());return;}
    s.stream=mic;await resume;if(active!==s)return;
    s.timer=setTimeout(()=>{if(active===s)stop('没有连上云端，麦克风已关闭');},15000);
    mic.getTracks().forEach(t=>t.addEventListener('ended',()=>{if(active===s)stop('麦克风已断开');},{once:true}));
    const ws=new WebSocket('wss://thai-suath-test-lftehsjtoz.cn-beijing.fcapp.run/stream');s.socket=ws;
    ws.onopen=()=>{if(active===s)ws.send(JSON.stringify({type:'start',invite:token,consent:true,language:s.lang}));};
    ws.onclose=()=>{if(active===s)stop('网络断开，已停麦');};
    ws.onerror=()=>{if(active===s)stop('连接失败，已停麦');};
    ws.onmessage=e=>{try{onMessage(s,JSON.parse(e.data));}catch{}};
    const pcm=new Pcm16(s.context.sampleRate,buffer=>{
      if(active!==s||!s.ready||ws.readyState!==WebSocket.OPEN)return;
      if(ws.bufferedAmount>96_000){stop('网络太慢，已停麦');return;}
      if(s.audioZero===null)s.audioZero=now()-100;
      ws.send(buffer);
    });
    s.input=s.context.createMediaStreamSource(mic);
    if(s.context.audioWorklet){
      try{
        await s.context.audioWorklet.addModule('worklet.mjs');
        if(active!==s)return;
        s.node=new AudioWorkletNode(s.context,'mic-pcm-v3',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
        s.node.port.onmessage=e=>{if(active===s)pcm.push(e.data);};
      }catch{if(active!==s)return;}
    }
    if(!s.node){
      s.node=s.context.createScriptProcessor(2048,1,1);
      s.node.onaudioprocess=e=>{e.outputBuffer.getChannelData(0).fill(0);if(active===s)pcm.push(e.inputBuffer.getChannelData(0));};
    }
    s.input.connect(s.node);s.node.connect(s.context.destination);
    s.captureReady=true;
    if(s.ready)clearTimeout(s.timer);
  }catch(e){if(active===s)stop(e.name==='NotAllowedError'?'未允许麦克风，没有上传声音':'无法开始，请重试');}
};
say(token?'选择语言，确认后点开始。':'请打开完整的私人邀请链接。');update();

$('privacy').textContent='我知道：开启后，麦克风声音会发到阿里云中国北京识别，文字会发到现有北京翻译服务。此网页不保存历史，服务商留存未核实。请先征得在场者同意，不使用敏感材料。';
$('privacyThai').textContent='เสียงจะถูกส่งไปยัง Alibaba Cloud ในปักกิ่ง ประเทศจีน และข้อความจะถูกส่งไปยังบริการแปลในปักกิ่ง เว็บไซต์นี้ไม่เก็บประวัติ Alibaba Cloud จะจัดเก็บข้อมูลการเรียกใช้และสัญญาว่าจะไม่ใช้ฝึกโมเดล แต่ไม่ได้ประกาศระยะเวลาเก็บ โปรดขอความยินยอมและอย่าใช้ข้อมูลที่ละเอียดอ่อน';
disclosed=true;$('consent').disabled=false;update();
