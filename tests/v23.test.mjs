import {readFileSync} from 'node:fs';
import {levelRms,captureVerdict,asrSilentVerdict,swapDirection} from '../bpath/interactive.mjs';
let fail=0;const eq=(n,g,w)=>{const a=JSON.stringify(g),b=JSON.stringify(w);
  if(a!==b){fail++;console.log('FAIL',n,'got',a,'want',b);}else console.log('PASS',n);};
eq('rms silence',levelRms(new Float32Array(100)),0);
eq('rms speech-ish',levelRms(new Float32Array(100).fill(0.1))>0.09,true);
const base={nowMs:10000,lastCallbackAt:9900,lastNonZeroAt:9900,contextState:'running',trackMuted:false,trackEnded:false,speaking:0,armedAt:5000};
eq('healthy ok',captureVerdict(base),'ok');
eq('readout never rebuilds',captureVerdict({...base,speaking:1,trackMuted:true}),'readout');
eq('muted track rebuilds',captureVerdict({...base,trackMuted:true}),'rebuild');
eq('ended track rebuilds',captureVerdict({...base,trackEnded:true}),'rebuild');
eq('suspended context rebuilds',captureVerdict({...base,contextState:'suspended'}),'rebuild');
eq('interrupted context rebuilds',captureVerdict({...base,contextState:'interrupted'}),'rebuild');
eq('no callbacks rebuilds',captureVerdict({...base,lastCallbackAt:8000}),'rebuild');
eq('zero level rebuilds',captureVerdict({...base,lastNonZeroAt:6000}),'rebuild');
eq('grace after resume waits',captureVerdict({...base,armedAt:9800,lastNonZeroAt:6000,contextState:'suspended'}),'wait');
// Four directions: same shared health path; second sentence after readout.
for(const [lang,target] of [['zh','th'],['th','zh'],['en','th'],['th','en']]){
  eq(`${lang}-${target} dead capture rebuilds`,captureVerdict({...base,lastNonZeroAt:0}),'rebuild');
  eq(`${lang}-${target} swap flips`,swapDirection(lang,target),[target,lang]);
}
eq('asr silent reconnects',asrSilentVerdict({nowMs:20000,speechSince:10000,lastAsrAt:9000,ready:true,speaking:0}),true);
eq('asr recent no reconnect',asrSilentVerdict({nowMs:20000,speechSince:10000,lastAsrAt:19000,ready:true,speaking:0}),false);
eq('no speech no reconnect',asrSilentVerdict({nowMs:20000,speechSince:0,lastAsrAt:0,ready:true,speaking:0}),false);
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../bpath/app.mjs',import.meta.url),'utf8');
eq('version >=v23',/v2026\.12\.20-(2[3-9]|[3-9]\d)/.test(html),true);
eq('level meter in page',html.includes('id="level"')&&html.includes('level-fill'),true);
eq('level wired',app.includes('showLevel(rms'),true);
eq('rebuild wired',app.includes('rebuildCapture(s,'),true);
eq('verify after readout',app.includes('verifyCapture(s)'),true);
eq('health tick wired',app.includes('healthTick(s)'),true);
eq('audio session not play-and-record (C-25)',!app.includes("type='play-and-record'"),true);
eq('echo window shrinks to actual end',app.includes('s.readout.until=unmuteAt+2000'),true);
eq('no fake listening claim',app.includes('正在恢复收音'),true);
eq('loud tap prompt on rebuild fail',app.includes('点一下页面任意处恢复收音'),true);
console.log(fail?`\n${fail} FAILURES`:'\nALL PASS');process.exit(fail?1:0);
