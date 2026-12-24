import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import {pttFinalKeep} from '../bpath/interactive.mjs';
const backend=readFileSync(new URL('../backend-v19/server.mjs',import.meta.url),'utf8');
const app=readFileSync(new URL('../bpath/app.mjs',import.meta.url),'utf8');
let n=0;const t=(name,fn)=>{fn();n++;console.log('ok',name)};
// extract real functions from backend source
const extract=name=>backend.match(new RegExp('function '+name+'\\([\\s\\S]*?\\n  \\}'))[0];
const medTranslationOk=new Function(extract('medTranslationOk')+';return medTranslationOk;')();
const medFinalKeep=new Function(extract('medFinalKeep')+';return medFinalKeep;')();
const SRC='I am not allergic to penicillin. I do not have a fever.';
// glossary dump samples (shape seen live 2026-12-24 en->th negation test)
t('dump semicolon entries rejected',()=>assert.equal(medTranslationOk(SRC,
  'ointment=ยาทา/ครีม; cream=ครีมทา; allergy=过敏/แพ้; fever=发烧/ไข้'),false));
t('dump newline entries rejected',()=>assert.equal(medTranslationOk(SRC,
  'allergy = แพ้\nfever = ไข้\npain = ปวด'),false));
t('dump long expansion rejected',()=>assert.equal(medTranslationOk('I have a fever.',
  'ฉันมีไข้ '.repeat(60)),false));
t('glossary header echo rejected',()=>assert.equal(medTranslationOk(SRC,
  'Medical glossary entries are English=Chinese/Thai; registration=ลงทะเบียน'),false));
// normal translations must not false-trigger
t('normal Thai negation accepted',()=>assert.equal(medTranslationOk(SRC,
  'ฉันไม่แพ้เพนิซิลลิน ฉันไม่มีไข้'),true));
t('Thai with 500mg accepted',()=>assert.equal(medTranslationOk(
  'Take amoxicillin 500mg twice a day after meals.',
  'กินอะม็อกซีซิลลิน 500mg วันละสองครั้ง หลังอาหาร'),true));
t('single equals vital sign accepted',()=>assert.equal(medTranslationOk(
  'My blood pressure is 120 over 80.','ความดันโลหิตของฉัน = 120/80'),true));
t('normal Chinese accepted',()=>assert.equal(medTranslationOk(
  'ฉันไม่แพ้เพนิซิลลิน','我对青霉素不过敏'),true));
t('long source long translation accepted',()=>assert.equal(medTranslationOk(
  'I need to register to see a skin specialist because I have an itchy rash on my arm and it has been getting worse for three days. I am not allergic to penicillin.',
  'ฉันต้องการลงทะเบียนเพื่อพบแพทย์ผิวหนัง เพราะฉันมีผื่นคันที่แขนและอาการแย่ลงมาสามวันแล้ว ฉันไม่แพ้เพนิซิลลิน'),true));
// single-character finals: backend med1 + frontend PTT
t('backend single 是/否/对/疼 kept',()=>{for(const w of ['是','否','对','疼','痒','好'])assert.equal(medFinalKeep(w),true,w)});
t('backend single 是。 kept',()=>assert.equal(medFinalKeep('是。'),true));
t('backend filler dropped',()=>{for(const w of ['嗯','啊','呃','哦'])assert.equal(medFinalKeep(w),false,w)});
t('backend empty dropped, number kept',()=>{assert.equal(medFinalKeep(''),false);assert.equal(medFinalKeep('3'),true);assert.equal(medFinalKeep('没有'),true)});
t('frontend ptt single 是 kept',()=>assert.equal(pttFinalKeep('是'),true));
t('frontend ptt filler dropped',()=>assert.equal(pttFinalKeep('嗯。'),false));
t('frontend ptt phrase/number/thai kept',()=>{assert.equal(pttFinalKeep('挂号'),true);assert.equal(pttFinalKeep('3'),true);assert.equal(pttFinalKeep('ใช่'),true)});
// wiring: med1-only, ordinary/drm21 unchanged
t('anomaly check medMode branch only',()=>{
  assert(backend.includes('if(targetScriptOk(t)&&medTranslationOk(text,t))'));
  assert(backend.includes("if(!medTranslationOk(text,retry))throw Error('med_anomaly')"));
  assert(backend.includes("if(lang==='en'||target==='en'||glossary)return qwenTranslate(text,ctl,onDelta);"));
});
t('final gate medMode only',()=>assert(backend.includes('if(medMode&&!medFinalKeep(m.text))return;')));
t('drm21 selection untouched',()=>assert(backend.includes("m.glossary==='drm21'?DRM_GLOSSARY:medMode?MED_GLOSSARY:''")));
t('guard anti-dump all targets',()=>assert.equal((backend.match(/Never copy or list glossary entries/g)||[]).length,3));
t('frontend version 30 sync',()=>{
  assert(app.includes('interactive.mjs?v=2026.12.24-31'));
  assert.equal(readFileSync(new URL('../bpath/version.txt',import.meta.url),'utf8').trim(),'2026.12.24-31')});
t('frontend ptt keep only in ptt branch',()=>assert(app.includes('if(s.ptt&&!pttFinalKeep(clean))')));
console.log(n+' passed');
