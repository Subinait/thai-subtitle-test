import {readFileSync} from 'node:fs';
import {readoutResumeDelayMs,silenceFrame,READOUT_ECHO_TAIL_MS,swapDirection} from '../bpath/interactive.mjs';
let fail=0; const eq=(name,got,want)=>{const g=JSON.stringify(got),w=JSON.stringify(want);
  if(g!==w){fail++;console.log('FAIL',name,'got',g,'want',w);}else console.log('PASS',name);};
// C-23: readout end auto-resumes capture in ALL four directions. The resume
// path is the shared speak queue (no per-direction branch), so each direction
// is exercised through the same delay/keepalive logic with its readout rate.
const rates={th:80,zh:190,en:65};
for(const [lang,target] of [['zh','th'],['th','zh'],['en','th'],['th','en']]){
  const est=Math.min(15000,Math.max(700,300+120*(rates[target]||90))); // long paragraph
  // TTS actually ends well before the estimate: mic must reopen after the
  // 700ms echo tail, NOT wait out the estimate (the reported bug).
  eq(`${lang}-${target} natural end resumes after echo tail`,
    readoutResumeDelayMs({naturalEnd:true,startedAt:0,endedAt:4000,estMs:est}),READOUT_ECHO_TAIL_MS);
  eq(`${lang}-${target} swap still flips`,swapDirection(lang,target),[target,lang]);
}
// Fallback (onend never fires) still bounded by estimate + tail.
eq('fallback waits estimate',readoutResumeDelayMs({naturalEnd:false,startedAt:0,endedAt:1000,estMs:5000}),4600);
eq('fallback past estimate resumes soon',readoutResumeDelayMs({naturalEnd:false,startedAt:0,endedAt:9000,estMs:5000}),600);
// Silence keepalive frame: 100ms mu-law silence, same size as speech frame.
const f=new Uint8Array(silenceFrame());
eq('silence frame 1600 bytes',f.length,1600);
eq('silence frame all 0xFF',f.every(b=>b===0xff),true);
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../bpath/app.mjs',import.meta.url),'utf8');
eq('version >=v22',/v2026\.12\.20-(2[2-9]|[3-9]\d)/.test(html),true);
// Mic track is never disabled for readout (iOS re-enable stall); gate+silence instead.
eq('no track disable on readout',app.includes('setMicMuted(s,true)'),false);
eq('silence keepalive wired',app.includes('startSilenceKeepalive(s)')&&app.includes('stopSilenceKeepalive(s)'),true);
eq('auto-resume status',app.includes('朗读完，正在听…可直接继续说')||app.includes('正在恢复收音'),true);
eq('context resumed on drain',app.includes('s.context?.resume()'),true);
eq('echo gate retained',app.includes('s.speaking>0')&&app.includes('isEcho'),true);
console.log(fail?`\n${fail} FAILURES`:'\nALL PASS'); process.exit(fail?1:0);
