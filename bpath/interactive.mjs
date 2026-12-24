// Interactive voice mode (2026-12-20 minimal version): turn-taking pairs.
// Jiang speaks one side, taps swap, the other side speaks; translation is
// read aloud sentence by sentence with the mic muted during readout.
// Pairs: English<->Thai and Thai<->Chinese. Pure logic, unit-tested.
export const PAIRS=[['en','th'],['th','zh']];
export function swapDirection(lang,target){
  return [target,lang];
}
export function pairOf(lang,target){
  return PAIRS.find(([a,b])=>(a===lang&&b===target)||(a===target&&b===lang))||null;
}
export function isInteractivePair(lang,target){return pairOf(lang,target)!==null;}

// C-23 readout resume: after TTS actually ends, reopen the mic after a short
// echo tail instead of waiting out the estimated readout duration (long Thai
// paragraphs estimated up to 15s, so the mic stayed dead long after the voice
// stopped and Ben had to stop/start). Estimate only bounds the fallback path
// where onend never fires. Shared by all four directions (zh-th, th-zh,
// en-th, th-en) because every readout goes through the same queue.
export const READOUT_ECHO_TAIL_MS=700;
export function readoutResumeDelayMs({naturalEnd,startedAt,endedAt,estMs}){
  if(naturalEnd)return READOUT_ECHO_TAIL_MS;
  return Math.max(0,startedAt+estMs-endedAt)+600;
}
// Mu-law silence frame (100ms, same size as a speech frame) sent upstream
// during readout so the cloud ASR session never starves while the mic gate
// discards real audio. 0xFF is G.711 mu-law silence.
export function silenceFrame(){return new Uint8Array(1600).fill(0xff).buffer;}

// C-24 capture health: v22 reopened the gate on schedule but never verified
// audio actually flowed again. On iOS, speechSynthesis switches the audio
// session; the mic track / AudioContext can come back muted or suspended and
// resume() does not guarantee capture. "Listening" must be earned by real
// callbacks with non-zero level, otherwise rebuild capture automatically.
export function levelRms(data){
  if(!data||!data.length)return 0;
  let sum=0;for(const v of data)sum+=v*v;
  return Math.sqrt(sum/data.length);
}
export const DEAD_LEVEL=0.00005; // exact-zero-ish: real mic noise floor is above this
export const SPEECH_LEVEL=0.01;
// Decide capture state. speaking>0 (readout) never rebuilds mid-readout.
// graceMs after (re)start/resume before zero-level counts as dead.
export function captureVerdict({nowMs,lastCallbackAt,lastNonZeroAt,contextState,trackMuted,trackEnded,speaking,armedAt}){
  if(speaking>0)return 'readout';
  if(trackEnded||trackMuted)return 'rebuild';
  if(contextState&&contextState!=='running')return nowMs-armedAt>1000?'rebuild':'wait';
  if(nowMs-lastCallbackAt>1500)return 'rebuild';
  if(nowMs-armedAt>2500&&nowMs-lastNonZeroAt>2500)return 'rebuild';
  return 'ok';
}
// ASR session silently dead: user audibly speaking (level) for a while but
// no partial/final came back. Reconnect the session (frames buffer+replay).
export function asrSilentVerdict({nowMs,speechSince,lastAsrAt,ready,speaking}){
  if(!ready||speaking>0||!speechSince)return false;
  return nowMs-speechSince>7000&&nowMs-lastAsrAt>7000;
}

// C-25 readout outcome: iOS can fire onstart/onend for an utterance that made
// no audible sound (audio-session switch after capture rebuild), so "ended"
// is not proof it was heard. An utterance that ends far faster than its text
// could be spoken, or never starts, is a failed readout: retry once, then
// alert loudly with a replay button. Never advance the queue silently.
export function readoutOutcome({started,startedAt,endedAt,estMs}){
  if(!started)return 'no-start';
  const dur=endedAt-startedAt;
  if(estMs>=1500&&dur<Math.min(900,estMs*0.3))return 'too-fast';
  return 'ok';
}
export const READOUT_MAX_RETRIES=1;

// C-30 hospital one-to-one (push-to-talk): ambient crowd speech must never be
// translated. Audio only passes while the big button is held AND the level is
// plausibly the holder's own close voice; 350ms hangover keeps word tails.
export const PTT_RMS=0.015;
export const PTT_HANGOVER_MS=350;
export function pttGate(rms,lastLoudAt,nowMs){
  const loud=rms>=PTT_RMS;
  return {loud,pass:loud||(lastLoudAt>0&&nowMs-lastLoudAt<=PTT_HANGOVER_MS)};
}
export function pttFinalKeep(text){
  const n=(text||'').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'');
  if(!n)return false;
  if(n.length>=2||/[0-9]/.test(n))return true;
  // v30: held-button mode is intentional speech, so a single-character
  // complete answer (是/否/对/疼) must display and read out; only pure
  // fillers stay dropped. Classroom/continuous modes never call this.
  return !'嗯啊呃哦唔哎呀'.includes(n);
}
