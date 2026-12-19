import {findNumbers,numberStatus} from '../bpath/numbers.mjs';
import {Reconnector,backoffMs,MAX_ATTEMPTS,ROTATE_MS} from '../bpath/reconnect.mjs';
let fail=0; const eq=(name,got,want)=>{const g=JSON.stringify(got),w=JSON.stringify(want);
  if(g!==w){fail++;console.log('FAIL',name,'got',g,'want',w);}else console.log('PASS',name);};
const vals=t=>findNumbers(t).map(n=>n.value);
// Error 2 regression: compound words containing numeral morphemes
eq('เรียบร้อย no number',vals('ไม่เรียบร้อยตัวพี่นะ อ่อนหวานเรียบร้อย'),[]);
eq('เรียบร้อย status none',numberStatus('ไม่เรียบร้อย เรียบร้อย','not neat, sweet and gentle'),'none');
eq('สามารถ no number',vals('สามารถทำได้'),[]);
eq('สามเหลี่ยม no number',vals('สามเหลี่ยม'),[]);
eq('ผ้าพันคอ no number',vals('ผ้าพันคอ'),[]);
eq('หกล้ม no number',vals('เขาหกล้ม'),[]);
eq('เก้าอี้ no number',vals('เก้าอี้ตัวนี้'),[]);
// Real numbers still flagged
eq('หนึ่งร้อยบาท =100',vals('หนึ่งร้อยบาท'),[100]);
eq('ร้อยบาท =100',vals('ร้อยบาท'),[100]);
eq('สองร้อยห้าสิบ =250',vals('สองร้อยห้าสิบ'),[250]);
eq('สิบเอ็ด =11',vals('สิบเอ็ด'),[11]);
eq('ยี่สิบ =20',vals('ยี่สิบ'),[20]);
eq('real number missing in translation = mismatch',
   numberStatus('หนึ่งร้อยบาท','some baht'),'mismatch'); // en words parse? hundred=100 -> check if parsed
eq('real number agrees = check',numberStatus('หนึ่งร้อยบาท','100 baht'),'check');
// Error 1: reconnect policy simulation
const r=new Reconnector(); const delays=[];
let d; while((d=r.plan('provider_error'))!==null)delays.push(d);
eq('provider_error retries 5x backoff',delays,[1000,2000,4000,8000,15000]);
eq('attempts capped',r.attempts,MAX_ATTEMPTS);
r.reset(); eq('reset after ready',r.plan('provider_closed'),1000);
eq('session_limit recoverable',new Reconnector().plan('session_limit'),1000);
eq('ws_close recoverable',new Reconnector().plan('ws_close'),1000);
eq('invite_required not retried',new Reconnector().plan('invite_required'),null);
eq('limit_reached not retried',new Reconnector().plan('limit_reached'),null);
eq('backoff cap',backoffMs(9),15000);
eq('rotate 8min',ROTATE_MS,480000);
console.log(fail?`\n${fail} FAILURES`:'\nALL PASS'); process.exit(fail?1:0);
