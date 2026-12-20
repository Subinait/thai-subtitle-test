import {readFileSync} from 'node:fs';
import {shouldStartNewParagraph,NEW_PARAGRAPH_GAP_MS,joinSegments} from '../bpath/accumulate.mjs';
let fail=0; const eq=(name,got,want)=>{const g=JSON.stringify(got),w=JSON.stringify(want);
  if(g!==w){fail++;console.log('FAIL',name,'got',g,'want',w);}else console.log('PASS',name);};
// C-22 pause paragraph rule: >6s gap final->next speech start = new box
eq('threshold 6s',NEW_PARAGRAPH_GAP_MS,6000);
const base={hasContent:true,lastFinalAt:100000,pending:0};
eq('short pause 2s same paragraph',shouldStartNewParagraph({...base,speechStartAt:102000}),false);
eq('thinking pause 5.9s same paragraph',shouldStartNewParagraph({...base,speechStartAt:105900}),false);
eq('exactly 6s same paragraph',shouldStartNewParagraph({...base,speechStartAt:106000}),false);
eq('resume after 6.1s new paragraph',shouldStartNewParagraph({...base,speechStartAt:106100}),true);
eq('resume after 30s new paragraph',shouldStartNewParagraph({...base,speechStartAt:130000}),true);
eq('empty box never rolls',shouldStartNewParagraph({...base,hasContent:false,speechStartAt:130000}),false);
eq('no previous final never rolls',shouldStartNewParagraph({hasContent:true,lastFinalAt:0,speechStartAt:130000}),false);
eq('translation pending blocks roll',shouldStartNewParagraph({...base,speechStartAt:130000,pending:1}),false);
// long segment within paragraph still accumulates unbroken
eq('long paragraph joins',joinSegments('First sentence.','Second sentence.'),'First sentence. Second sentence.');
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../bpath/app.mjs',import.meta.url),'utf8');
eq('version >= v21',/v2026\.12\.20-(2[1-9]|[3-9][0-9])/.test(html),true);
eq('pause roll wired on first partial',app.includes('awaitingSpeech')&&app.includes('maybeRollForPause'),true);
console.log(fail?`\n${fail} FAILURES`:'\nALL PASS'); process.exit(fail?1:0);
