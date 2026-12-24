import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import {pttGate,pttFinalKeep,PTT_RMS} from '../bpath/interactive.mjs';
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../bpath/app.mjs',import.meta.url),'utf8');
const backend=readFileSync(new URL('../backend-v14/server.mjs',import.meta.url),'utf8');
let n=0;const t=(name,fn)=>{fn();n++;console.log('ok',name)};
// noise gate: room murmur below threshold never passes without recent loud voice
t('ambient below threshold blocked',()=>assert.equal(pttGate(PTT_RMS/3,0,10000).pass,false));
t('close voice passes',()=>assert.equal(pttGate(0.05,0,10000).pass,true));
t('hangover keeps word tail 300ms',()=>assert.equal(pttGate(0.002,10000,10300).pass,true));
t('hangover expires 400ms',()=>assert.equal(pttGate(0.002,10000,10400).pass,false));
// fragment filter
t('single filler dropped',()=>assert.equal(pttFinalKeep('嗯。'),false));
t('short real phrase kept',()=>assert.equal(pttFinalKeep('挂号'),true));
t('number kept',()=>assert.equal(pttFinalKeep('3'),true));
t('thai phrase kept',()=>assert.equal(pttFinalKeep('ลงทะเบียนครับ'),true));
// UI wiring
t('hospital mode button',()=>assert(html.includes('id="mode-ptt"')&&html.includes('一对一·医院')));
t('big ptt button',()=>assert(html.includes('id="ptt"')&&html.includes('按住说话')));
t('version 29 sync',()=>{assert(html.includes('v2026.12.24-30'));
  assert.equal(readFileSync(new URL('../bpath/version.txt',import.meta.url),'utf8').trim(),'2026.12.24-30')});
t('six directions intact',()=>{for(const id of ['th-zh','zh-th','th-en','en-th','zh-en','en-zh'])
  assert(html.includes(`id="${id}"`))});
t('not held = nothing sent',()=>assert(app.includes('if(!pttHeld){pcm.reset();return;}')));
t('partial ignored when not held',()=>assert(app.includes('if(s.ptt&&!pttHeld)return;')));
t('no grey preview in ptt',()=>assert(app.includes("if(s.ptt)return; // C-30")));
t('med glossary flag sent',()=>assert(app.includes("glossary:s.ptt?'med1':undefined")));
t('mode persisted',()=>assert(app.includes("localStorage.setItem('uiMode',mode)")));
t('release flushes silence',()=>assert(app.includes('pttFlushTimer=setInterval')));
// backend medical glossary
t('backend med glossary terms',()=>{for(const w of ['registration','skin specialist','allergy','dosage','ลงทะเบียน','แพทย์ผิวหนัง','แพ้'])
  assert(backend.includes(w),w)});
t('backend preview off in med',()=>assert(backend.includes('if(medMode)return; // hospital PTT')));
t('backend drm glossary untouched',()=>assert(backend.includes("m.glossary==='drm21'?DRM_GLOSSARY")));
console.log(n+' passed');
