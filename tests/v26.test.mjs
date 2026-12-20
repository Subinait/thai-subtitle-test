import {readFileSync} from 'node:fs';
import {numberStatus} from '../bpath/numbers.mjs';
let fail=0;const eq=(n,g,w)=>{const a=JSON.stringify(g),b=JSON.stringify(w);
  if(a!==b){fail++;console.log('FAIL',n,'got',a,'want',b);}else console.log('PASS',n);};
// C-27 screenshot sentence: 1979年三月二十号 -> 20 มีนาคม พ.ศ. 2522 (1979+543).
eq('screenshot zh->th BE no alarm',
  numberStatus('亚洲理工学院成立于一九七九年三月二十号。',
    'สถาบันเทคโนโลยีแห่งเอเชียก่อตั้งขึ้นเมื่อวันที่ 20 มีนาคม พ.ศ. 2522'),'check');
// Reverse: Thai BE source -> Chinese CE.
eq('th BE -> zh CE no alarm',
  numberStatus('ก่อตั้งเมื่อวันที่ 20 มีนาคม พ.ศ. 2522','成立于1979年3月20号'),'check');
eq('en -> th BE no alarm',
  numberStatus('Founded on 20 March 1979','ก่อตั้ง 20 มีนาคม พ.ศ. 2522'),'check');
eq('zh 佛历 -> CE no alarm',numberStatus('佛历2522年','ปี ค.ศ. 1979'),'check');
eq('B.E. marker no alarm',numberStatus('in B.E. 2522','1979年'),'check');
// True errors still alarm.
eq('wrong BE year mismatch',
  numberStatus('成立于一九七九年','ก่อตั้ง พ.ศ. 2523'),'mismatch');
eq('bare 2522 vs 1979 no marker mismatch',numberStatus('2522','1979'),'mismatch');
eq('1200 -> 120 mismatch',numberStatus('หนึ่งพันสองร้อยบาท','120 baht'),'mismatch');
eq('100 -> 10 mismatch',numberStatus('หนึ่งร้อยบาท','10 baht'),'mismatch');
eq('day wrong mismatch',
  numberStatus('三月二十号','วันที่ 21 มีนาคม'),'mismatch');
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
eq('version >=v26',/v2026\.12\.20-(2[6-9]|[3-9]\d)/.test(html),true);
console.log(fail?`${fail} FAILURES`:'ALL PASS');process.exit(fail?1:0);
