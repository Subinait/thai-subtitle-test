import {readFileSync} from 'node:fs';
import {readoutOutcome,READOUT_MAX_RETRIES,swapDirection} from '../bpath/interactive.mjs';
let fail=0;const eq=(n,g,w)=>{const a=JSON.stringify(g),b=JSON.stringify(w);
  if(a!==b){fail++;console.log('FAIL',n,'got',a,'want',b);}else console.log('PASS',n);};
// Long Thai sentence (est ~4s) ending in 200ms = silent on iOS, must retry.
eq('too-fast long readout fails',readoutOutcome({started:true,startedAt:1000,endedAt:1200,estMs:4000}),'too-fast');
eq('normal readout ok',readoutOutcome({started:true,startedAt:1000,endedAt:4200,estMs:4000}),'ok');
eq('never started fails',readoutOutcome({started:false,startedAt:0,endedAt:2500,estMs:4000}),'no-start');
eq('short word fast end ok',readoutOutcome({started:true,startedAt:1000,endedAt:1300,estMs:900}),'ok');
eq('retry once',READOUT_MAX_RETRIES,1);
// Four directions continuous: same shared readout path, swap still flips.
for(const [lang,target] of [['zh','th'],['th','zh'],['en','th'],['th','en']])
  eq(`${lang}-${target} swap flips`,swapDirection(lang,target),[target,lang]);
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../bpath/app.mjs',import.meta.url),'utf8');
eq('version >=v24',/v2026\.12\.20-(2[4-9]|[3-9]\d)/.test(html),true);
eq('no play-and-record',!app.includes("type='play-and-record'"),true);
eq('audio session auto',app.includes("navigator.audioSession.type='auto'"),true);
eq('readout outcome wired',app.includes('readoutOutcome({started'),true);
eq('auto re-speak retry',app.includes('正在自动重念'),true);
eq('replay button in page',html.includes('id="replay"'),true);
eq('replay wired',app.includes("$('replay').onclick"),true);
eq('loud alert on readout fail',app.includes('点「重念上一句」'),true);
eq('rebuild deferred during readout',app.includes('s.rebuildPending=reason'),true);
eq('pending rebuild after queue drains',app.includes('rebuildCapture(s,r)'),true);
eq('resume before speak',app.includes('speechSynthesis.paused'),true);
console.log(fail?`\n${fail} FAILURES`:'\nALL PASS');process.exit(fail?1:0);
