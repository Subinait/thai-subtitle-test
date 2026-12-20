// C-19 regression: iOS TTS must be unlocked inside a user gesture, and
// readout failure must be visible, never silent. Static wiring checks
// (speechSynthesis itself only exists on a real device).
import {readFileSync} from 'node:fs';
const app=readFileSync(new URL('../bpath/app.mjs',import.meta.url),'utf8');
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
let fail=0;const ok=(n,c)=>{if(!c){fail++;console.log('FAIL',n);}else console.log('PASS',n);};
ok('unlockTTS defined',/function unlockTTS\(\)/.test(app));
ok('unlock speaks silent utterance',/u\.volume=0/.test(app)&&/speechSynthesis\.speak\(u\)/.test(app));
ok('start tap unlocks synchronously',/\$\('start'\)\.onclick=\(\)=>\{unlockTTS\(\);startListening\(\);\}/.test(app));
ok('voice mode tap unlocks',/if\(on\)unlockTTS\(\)/.test(app));
ok('swap tap unlocks',/\$\('swap'\)\.onclick=async\(\)=>\{\s*unlockTTS\(\);/.test(app));
ok('speak checkbox unlocks',/if\(\$\('speak'\)\.checked\)unlockTTS\(\)/.test(app));
ok('resume before speak (iOS paused synth)',/speechSynthesis\.resume\(\);speechSynthesis\.speak\(u\)/.test(app));
ok('utterance retained',/s\.currentUtterance=u/.test(app));
ok('no-start visible warning',/朗读没出声/.test(app)&&/onstart/.test(app));
ok('missing voice pack warning',/语音包/.test(app));
ok('version v18',html.includes('v2026.12.20-18')&&app.includes('v=2026.12.20-18'));
ok('readout still default off in subtitle mode',/forceSpeakOff/.test(app));
console.log(fail?fail+' FAILURES':'ALL PASS');process.exit(fail?1:0);
