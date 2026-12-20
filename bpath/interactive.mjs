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
