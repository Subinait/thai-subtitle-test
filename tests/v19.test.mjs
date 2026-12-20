import {findNumbers,numberStatus} from '../bpath/numbers.mjs';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
let fail=0; const eq=(name,got,want)=>{const g=JSON.stringify(got),w=JSON.stringify(want);
  if(g!==w){fail++;console.log('FAIL',name,'got',g,'want',w);}else console.log('PASS',name);};
// C-20: Ben screenshot 2026-12-20 09:58 — padded :00 minutes must not alarm
eq('screenshot th->en 3:00 PM = check',
   numberStatus('สวัสดีครับ การประชุมเริ่มบ่ายสามโมงเย็น','Hi, the meeting starts at 3:00 PM.'),'check');
eq('3:00 is one highlighted span',findNumbers('starts at 3:00 PM').map(n=>n.text),['3:00']);
eq('15:00 = บ่ายสามโมง',numberStatus('ประชุมบ่ายสามโมง','meeting at 15:00'),'check');
eq('สามโมงครึ่ง = 3:30',numberStatus('ประชุมสามโมงครึ่ง','meeting at 3:30 PM'),'check');
eq('half past three = สามโมงครึ่ง',numberStatus('meeting at half past three','ประชุมสามโมงครึ่ง'),'check');
eq('en->th 3:00 = สามโมง',numberStatus('meeting at 3:00 PM','ประชุมบ่ายสามโมง'),'check');
eq('zh 三点 = 3:00 no alarm',numberStatus('会议下午三点开始','meeting starts at 3:00 PM'),'check');
eq('thai digits time ๓:๐๐',numberStatus('ประชุมบ่ายสามโมง','ประชุม ๓:๐๐'),'check');
// Real errors must still alarm (Lily gate)
eq('1200 -> 120 mismatch',numberStatus('หนึ่งพันสองร้อยบาท','120 baht'),'mismatch');
eq('100 -> 10 mismatch',numberStatus('หนึ่งร้อยบาท','10 baht'),'mismatch');
eq('3:45 vs สามโมงครึ่ง mismatch',numberStatus('ประชุมสามโมงครึ่ง','meeting at 3:45 PM'),'mismatch');
eq('4:00 vs สามโมง mismatch',numberStatus('ประชุมบ่ายสามโมง','meeting at 4:00 PM'),'mismatch');
eq('floor 12 -> 2 mismatch',numberStatus('ชั้นสิบสอง','2nd floor'),'mismatch');
eq('no numbers = none',numberStatus('สวัสดีครับ','hello'),'none');
eq('version >= v19',/v2026\.12\.20-(19|2\d)/.test(html),true);
console.log(fail?`\n${fail} FAILURES`:'\nALL PASS'); process.exit(fail?1:0);
