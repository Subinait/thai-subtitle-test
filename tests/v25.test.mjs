import {readFileSync} from 'node:fs';
import {findNumbers,numberStatus} from '../bpath/numbers.mjs';
let fail=0;const eq=(n,g,w)=>{const a=JSON.stringify(g),b=JSON.stringify(w);
  if(a!==b){fail++;console.log('FAIL',n,'got',a,'want',b);}else console.log('PASS',n);};
// C-26 screenshot sentence: 一个 = indefinite, Thai has no number -> no alarm.
eq('screenshot sentence no alarm',
  numberStatus('我作为一个主讲人，我的主要课题是中国经验的借鉴。',
    'ในฐานะวิทยากรหลัก หัวข้อหลักของฉันคือการนำบทเรียนจากประสบการณ์ของจีนมาประยุกต์ใช้'),'none');
eq('一个 not highlighted',findNumbers('我作为一个主讲人').length,0);
eq('一位老师 indefinite',numberStatus('一位老师来了','ครูมาแล้ว'),'none');
eq('一场会议 indefinite',numberStatus('一场会议','การประชุม'),'none');
// True quantities still count and alarm.
eq('一百元 = หนึ่งร้อยบาท',numberStatus('一百元','หนึ่งร้อยบาท'),'check');
eq('一千 mismatch when dropped',numberStatus('一千元','บาท'),'mismatch');
eq('一楼 = ชั้นหนึ่ง',numberStatus('在一楼','อยู่ชั้นหนึ่ง'),'check');
eq('一楼 vs ชั้นสอง mismatch',numberStatus('在一楼','อยู่ชั้นสอง'),'mismatch');
eq('第一 counts',findNumbers('第一名').map(n=>n.value),[1]);
eq('两个人 = สองคน',numberStatus('两个人','สองคน'),'check');
eq('一个人 vs สองคน mismatch',numberStatus('一个人','สองคน'),'mismatch');
eq('1200 -> 120 mismatch',numberStatus('หนึ่งพันสองร้อยบาท','120 baht'),'mismatch');
eq('100 -> 10 mismatch',numberStatus('หนึ่งร้อยบาท','10 baht'),'mismatch');
// Thai lone หนึ่ง indefinite mirror.
eq('คนหนึ่ง indefinite',numberStatus('มีคนหนึ่งมา','有个人来了'),'none');
eq('หนึ่งร้อย still counts',findNumbers('หนึ่งร้อยบาท').map(n=>n.value),[100]);
eq('ชั้นหนึ่ง floor counts',findNumbers('ชั้นหนึ่ง').map(n=>n.value),[1]);
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
eq('version >=v25',/v2026\.12\.20-(2[5-9]|[3-9]\d)/.test(html),true);
console.log(fail?`${fail} FAILURES`:'ALL PASS');process.exit(fail?1:0);
