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
