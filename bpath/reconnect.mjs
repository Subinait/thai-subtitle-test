// Auto-reconnect policy for recoverable ASR session failures.
// Pure logic, no DOM — unit-tested with node. Provider-side session errors
// (DashScope error event / upstream close / session duration cap) must not
// stop the microphone: the client keeps capturing, buffers frames, and
// reconnects with exponential backoff. Only after MAX_ATTEMPTS consecutive
// failures does it give up and ask the user to tap Start.
export const RECOVERABLE=new Set([
  'provider_error','provider_closed','provider_unavailable',
  'provider_timeout','session_limit','network_slow',
  'ws_close','ws_error','ready_timeout',
]);
export const MAX_ATTEMPTS=5;
// Proactive session rotation: reconnect before provider/backend session
// duration caps (backend SESSION_SECONDS, DashScope session limits) can
// kill the session mid-sentence. 8 minutes is safely under known caps.
export const ROTATE_MS=8*60*1000;
export function backoffMs(attempt){ // attempt is 1-based
  return Math.min(15000,1000*2**(attempt-1));
}
export class Reconnector{
  constructor(){this.attempts=0;}
  // Returns delay ms before next attempt, or null to give up / not retry.
  plan(reason){
    if(!RECOVERABLE.has(reason))return null;
    if(this.attempts>=MAX_ATTEMPTS)return null;
    this.attempts++;
    return backoffMs(this.attempts);
  }
  reset(){this.attempts=0;}
}
