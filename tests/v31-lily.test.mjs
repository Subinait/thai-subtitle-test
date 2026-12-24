import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import {TurnMachine,pointerOutsideButton,criticalSlots,isCritical,shortAnswerKind,PROCESSING_TIMEOUT_MS} from '../bpath/turn.mjs';
const app=readFileSync(new URL('../bpath/app.mjs',import.meta.url),'utf8');
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
const backend=readFileSync(new URL('../backend-v20/server.mjs',import.meta.url),'utf8');
let n=0;const t=(name,fn)=>{fn();n++;console.log('ok',name)};
// --- state machine: cancel / cross-turn / mutex states ---
t('turn lifecycle recording->processing->confirm->playing->idle',()=>{
  const m=new TurnMachine();const id=m.begin();
  assert.equal(m.state,'recording');assert.equal(m.release(id),true);
  assert.equal(m.state,'processing');assert.equal(m.acceptFinal(id),true);
  assert.equal(m.toConfirm(id),true);assert.equal(m.toPlaying(id),true);
  assert.equal(m.toIdle(id),true);assert.equal(m.state,'idle');});
t('cancel invalidates old turn events',()=>{
  const m=new TurnMachine();const id=m.begin();m.release(id);m.cancel();
  assert.equal(m.state,'cancelled');
  assert.equal(m.acceptFinal(id),false);assert.equal(m.acceptTranslation(id),false);
  assert.equal(m.isCurrent(id),false);});
t('new turn rejects previous turn final/translation',()=>{
  const m=new TurnMachine();const a=m.begin();m.release(a);
  const b=m.begin();assert.notEqual(a,b);
  assert.equal(m.acceptFinal(a),false);assert.equal(m.acceptTranslation(a),false);
  assert.equal(m.acceptFinal(b),true);});
t('error state rejects late translation',()=>{
  const m=new TurnMachine();const id=m.begin();m.release(id);m.fail();
  assert.equal(m.state,'error');assert.equal(m.acceptTranslation(id),false);});
t('release only from recording',()=>{
  const m=new TurnMachine();const id=m.begin();
  assert.equal(m.release(id),true);assert.equal(m.release(id),false);});
t('slide-out margin: inside drift ok, far outside cancels',()=>{
  const r={left:20,right:380,top:400,bottom:504};
  assert.equal(pointerOutsideButton(200,450,r),false);
  assert.equal(pointerOutsideButton(395,450,r),false); // within 28px margin
  assert.equal(pointerOutsideButton(430,450,r),true);
  assert.equal(pointerOutsideButton(200,350,r),true);});
t('processing timeout is 8s',()=>assert.equal(PROCESSING_TIMEOUT_MS,8000));
// --- critical slots: fail-closed confirm gate ---
t('allergy+negation critical zh',()=>{const s=criticalSlots('我对青霉素不过敏');
  assert(s.includes('过敏')&&s.includes('药名')&&s.includes('否定'),s.join(','));});
t('dosage critical zh',()=>{const s=criticalSlots('阿莫西林每天吃两次，每次一片500毫克，饭后吃');
  assert(s.includes('剂量单位')&&s.includes('数字')&&s.includes('频次'),s.join(','));});
t('negation critical en',()=>assert(isCritical('I am not allergic to penicillin. I do not have a fever.','ฉันไม่แพ้เพนิซิลลิน')));
t('negation critical th',()=>assert(isCritical('ฉันไม่แพ้เพนิซิลลิน ฉันไม่มีไข้','我不对青霉素过敏')));
t('left/right + time critical',()=>{const s=criticalSlots('左手疼，下午3点复诊');
  assert(s.includes('左右')&&s.includes('时间'),s.join(','));});
t('plain registration sentence not critical',()=>{
  // 挂号/皮肤专科 alone: no number/negation/drug/dose -> auto-read allowed
  assert.equal(isCritical('我要挂号看皮肤专科','ฉันต้องการลงทะเบียนเพื่อพบแพทย์ผิวหนัง'),false);});
t('plain direction sentence not critical',()=>assert.equal(isCritical('机场在哪里？附近有便利店吗？','สนามบินอยู่ที่ไหน'),false));
// --- short answers: hesitation never becomes yes ---
t('hesitation kind',()=>{for(const w of ['嗯','啊','呃','嗯。','เอ่อ','um'])assert.equal(shortAnswerKind(w),'hesitation',w);});
t('yes/no kinds kept',()=>{assert.equal(shortAnswerKind('是'),'yes');
  assert.equal(shortAnswerKind('是的'),'yes');assert.equal(shortAnswerKind('ใช่'),'yes');
  assert.equal(shortAnswerKind('没有'),'no');assert.equal(shortAnswerKind('ไม่'),'no');});
// --- backend v20 precise recall <=8 ---
const block=backend.slice(backend.indexOf('const MED_GLOSSARY='),backend.indexOf('const samples={'));
const {medGlossaryFor,MED_ENTRIES}=new Function(block+';return {medGlossaryFor,MED_ENTRIES};')();
const count=g=>(g.match(/=/g)||[]).length;
t('glossary parsed >120 entries',()=>assert(MED_ENTRIES.length>120,MED_ENTRIES.length));
t('recall cardiology+neurology zh short names',()=>{
  const g=medGlossaryFor('我要挂心血管科和神经科');
  assert(g.includes('แผนกโรคหัวใจ')&&g.includes('แผนกประสาทวิทยา'),g);assert(count(g)<=8);});
t('recall skin+allergy zh',()=>{
  const g=medGlossaryFor('我要挂号看皮肤专科，我对青霉素过敏');
  assert(g.includes('แพทย์ผิวหนัง')&&g.includes('แพ้'),g);assert(count(g)<=8);});
t('recall allergy core floor en negation',()=>{
  const g=medGlossaryFor('I am not allergic to penicillin. I do not have a fever.');
  assert(g.includes('allergy/allergic=过敏/แพ้'),g);assert(count(g)<=8);});
t('recall capped at 8 with many departments',()=>{
  const g=medGlossaryFor('see cardiology and neurology and dermatology and orthopedics and ophthalmology and dentistry and pediatrics and urology and gynecology and oncology');
  assert.equal(count(g),8,g);});
t('recall no-hit = core only (2)',()=>assert.equal(count(medGlossaryFor('机场在哪里')),2));
t('recall thai source hits',()=>{
  const g=medGlossaryFor('ฉันต้องการลงทะเบียนพบแพทย์ผิวหนัง ฉันแพ้เพนิซิลลิน');
  assert(g.includes('แพทย์ผิวหนัง'),g);assert(count(g)<=8);});
t('prompt exact-preservation no conversion',()=>{
  const g=medGlossaryFor('阿莫西林500毫克');
  assert(g.includes('never convert, round, infer or soften'),g);
  assert(g.includes('left/right'),g);});
t('v19 guards retained in v20',()=>{
  assert(backend.includes('medTranslationOk')&&backend.includes('targetScriptOk'));
  assert(backend.includes("if(!medTranslationOk(text,retry))throw Error('med_anomaly')"));});
t('drm21 path untouched v20',()=>assert(backend.includes("m.glossary==='drm21'?DRM_GLOSSARY:''")));
t('med recall wired only in medMode',()=>assert(backend.includes('(medMode?medGlossaryFor(text):glossary)')));
// --- frontend wiring ---
t('version 31 sync',()=>{assert(html.includes('v2026.12.24-31'));
  assert.equal(readFileSync(new URL('../bpath/version.txt',import.meta.url),'utf8').trim(),'2026.12.24-31');
  assert(app.includes("turn.mjs?v=2026.12.24-31"));});
t('confirm card + cancel + replay UI',()=>{
  for(const id of ['confirm-card','confirm-yes','confirm-no','ptt-cancel','ptt-replay','turn-state'])
    assert(html.includes('id="'+id+'"'),id);});
t('pointercancel cancels not translates',()=>{
  assert(app.includes("addEventListener('pointercancel',()=>pttCancel("));
  assert(!app.includes("addEventListener('pointercancel',pttRelease)"));});
t('slide-out pointermove cancel',()=>assert(app.includes('pointerOutsideButton(e.clientX,e.clientY')));
t('blur/offline cancel, no auto-resume',()=>{
  assert(app.includes("addEventListener('blur'")&&app.includes("addEventListener('offline'"));
  assert(app.includes('不自动恢复'));});
t('critical gate before speak',()=>{
  assert(app.includes('if(slots.length)showConfirm('));
  assert(app.includes("slots.push('是非回答')"));});
t('stale speak skipped',()=>assert(app.includes('item.turnId!==turn.turnId')));
t('release immediate feedback + 8s timeout',()=>{
  assert(app.includes("say('已停止，正在翻译…')"));
  assert(app.includes('PROCESSING_TIMEOUT_MS'));});
t('classroom path not gated by turn',()=>{
  // turn checks only inside s.ptt branches
  assert(app.includes('if(s.ptt&&!turn.acceptTranslation(row.turnId))'));
  assert(app.includes("if(s.ptt)return; // C-30"));});
console.log(n+' passed');
