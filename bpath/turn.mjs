// v31 (Lily peer review): explicit cancellable turn state machine for
// hospital push-to-talk + critical-slot confirmation gate. Pure logic,
// unit-tested. Classroom/continuous modes never use this module.
export const TURN_STATES=['idle','recording','processing','confirm','playing','cancelled','error'];
export const PROCESSING_TIMEOUT_MS=8000;
// Slide-out cancel: pointer leaving the button by more than this margin
// cancels the turn (distinct from normal release = translate). Margin
// avoids accidental cancels from small finger drift on the big button.
export const SLIDE_OUT_MARGIN_PX=28;
export function pointerOutsideButton(x,y,rect,margin=SLIDE_OUT_MARGIN_PX){
  return x<rect.left-margin||x>rect.right+margin||y<rect.top-margin||y>rect.bottom+margin;
}
export class TurnMachine{
  constructor(){this.state='idle';this.turnId=0;this.finalSeen=false;}
  // Start a new turn; returns its id. Any event tagged with an older id
  // is stale and must be ignored (no cross-turn bleed).
  begin(){this.turnId++;this.state='recording';this.finalSeen=false;return this.turnId;}
  isCurrent(id){return id===this.turnId&&this.state!=='cancelled'&&this.state!=='error';}
  // Normal release: recording -> processing. Returns false if not recording.
  release(id){if(id!==this.turnId||this.state!=='recording')return false;this.state='processing';return true;}
  // Accept at most one ASR final per turn, only while processing (finals
  // normally arrive after release flush). A late final from a cancelled
  // or previous turn is rejected.
  acceptFinal(id){
    // Pause-segmented speech can final more than once per held turn;
    // accept in recording/processing of the current turn only. Finals
    // arriving after cancel/error or from an older turn are rejected.
    if(id!==this.turnId||(this.state!=='recording'&&this.state!=='processing'))return false;
    this.finalSeen=true;return true;
  }
  acceptTranslation(id){return id===this.turnId&&['recording','processing','confirm'].includes(this.state);}
  toConfirm(id){if(!this.acceptTranslation(id))return false;this.state='confirm';return true;}
  toPlaying(id){if(id!==this.turnId)return false;
    if(this.state!=='processing'&&this.state!=='confirm'&&this.state!=='idle')return false;
    this.state='playing';return true;}
  toIdle(id){if(id!==undefined&&id!==this.turnId)return false;
    if(this.state==='cancelled'||this.state==='error')return false;
    this.state='idle';return true;}
  // Cancel invalidates the turn id so late packets/TTS callbacks die.
  cancel(){this.turnId++;this.state='cancelled';this.finalSeen=false;return this.turnId;}
  fail(){this.turnId++;this.state='error';this.finalSeen=false;return this.turnId;}
  get busy(){return ['recording','processing','confirm','playing'].includes(this.state);}
}
// Critical-slot detection (zh/en/th): a hit means the translation is NOT
// auto-read; the user sees source+translation+direction and confirms.
// Fail-closed: when in doubt, ask. Categories returned for the card label.
const NEG=/没有|不能|不要|别吃|禁止|无过敏|不过敏|未|ไม่|ไม่มี|ห้าม|อย่า|ไม่ใช่|ไม่แพ้|\bno\b|\bnot\b|\bnever\b|don'?t|do not|cannot|can'?t/i;
const ALLERGY=/过敏|แพ้|ภูมิแพ้|allerg/i;
const DRUG=/青霉素|阿莫西林|头孢|布洛芬|对乙酰氨基酚|胰岛素|二甲双胍|阿司匹林|西林|霉素|沙星|洛尔|普利|他汀|地平|拉唑|替丁|penicillin|amoxicillin|cephalosporin|ibuprofen|paracetamol|acetaminophen|insulin|metformin|aspirin|cillin|mycin|floxacin|olol\b|pril\b|statin|prazole|เพนิซิลลิน|อะม็อกซีซิลลิน|พาราเซตามอล|ไอบูโพรเฟน/i;
const UNIT=/毫克|微克|克|毫升|升|片|粒|胶囊|瓶|支|滴|mg|mcg|µg|ml|cc\b|tablet|capsule|มิลลิกรัม|เม็ด|แคปซูล|มิลลิลิตร/i;
const NUMBER=/[0-9０-９]|[一二三四五六七八九十百千万两][\s\S]{0,3}?(?:点|时|分|次|片|粒|天|周|月|年|岁|元|度|号|楼|床)|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|thousand)\b|หนึ่ง|สอง|สาม|สี่|ห้า|หก|เจ็ด|แปด|เก้า|สิบ|ร้อย|พัน/i;
const SIDE=/左|右|\bleft\b|\bright\b|ซ้าย|ขวา/i;
const TIME=/\d{1,2}[:：]\d{2}|[上下]午|早上|晚上|中午|点钟|点半|\bam\b|\bpm\b|o'clock|โมง|ทุ่ม|เช้า|เย็น|บ่าย/i;
const FREQ=/每天|每日|每[天周月年]|一天[一二三四五六0-9]次|饭前|饭后|睡前|空腹|once|twice|daily|every day|before meals|after meals|วันละ|ครั้ง|ก่อนอาหาร|หลังอาหาร/i;
export function criticalSlots(text){
  const t=text||'';const out=[];
  if(ALLERGY.test(t))out.push('过敏');
  if(DRUG.test(t))out.push('药名');
  if(UNIT.test(t))out.push('剂量单位');
  if(NUMBER.test(t))out.push('数字');
  if(NEG.test(t))out.push('否定');
  if(SIDE.test(t))out.push('左右');
  if(TIME.test(t))out.push('时间');
  if(FREQ.test(t))out.push('频次');
  return out;
}
export function isCritical(src,dst){return criticalSlots((src||'')+' '+(dst||'')).length>0;}
// Short answers: clear yes/no kept; hesitation/filler never becomes a yes.
export function shortAnswerKind(text){
  const n=(text||'').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
  if(!n)return 'empty';
  if(/^(嗯|啊|呃|哦|唔|哎|呀|เอ่อ|อืม|uh|um|er)$/.test(n))return 'hesitation';
  if(/^(是|是的|对|对的|好|好的|ใช่|ครับ|ค่ะ|yes|yeah)$/.test(n))return 'yes';
  if(/^(不|不是|没有|否|ไม่|ไม่ใช่|ไม่มี|no|not)$/.test(n))return 'no';
  return 'other';
}
