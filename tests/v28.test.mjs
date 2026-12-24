import assert from 'node:assert';
import {readFileSync} from 'node:fs';
import {numberStatus} from '../bpath/numbers.mjs';
import {swapDirection} from '../bpath/interactive.mjs';
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
const app=readFileSync(new URL('../bpath/app.mjs',import.meta.url),'utf8');
let n=0;const t=(name,fn)=>{fn();n++;console.log('ok',name)};
// six direction buttons, paired rows
for(const id of ['th-zh','zh-th','th-en','en-th','zh-en','en-zh'])
  t('button '+id,()=>assert(html.includes(`id="${id}"`)));
t('zh-en label',()=>assert(html.includes('中文 → 英文')&&html.includes('英文 → 中文')));
t('app labels+handlers',()=>{assert(app.includes("'zh-en':'中文 → 英文'"));assert(app.includes("'en-zh':'英文 → 中文'"));assert(app.includes("'zh-en','en-zh'"))});
t('version 28',()=>{assert(html.includes('v2026.12.24-30'));assert.equal(readFileSync(new URL('../bpath/version.txt',import.meta.url),'utf8').trim(),'2026.12.24-30')});
t('swap zh-en',()=>assert.deepEqual(swapDirection('zh','en'),['en','zh']));
t('swap en-zh',()=>assert.deepEqual(swapDirection('en','zh'),['zh','en']));
// numbers zh<->en: correct no alarm, wrong alarm
t('zh-en time ok',()=>assert.equal(numberStatus('会议下午三点开始','The meeting starts at 3:00 PM'),'check'));
t('en-zh time ok',()=>assert.equal(numberStatus('The meeting starts at 3:00 PM','会议下午三点开始'),'check'));
t('zh-en wrong alarms',()=>assert.equal(numberStatus('一共一千二百元','It costs 120 yuan in total'),'mismatch'));
t('en-zh wrong alarms',()=>assert.equal(numberStatus('It costs 1200 yuan','一共一百二十元'),'mismatch'));
t('zh-en date ok',()=>assert.equal(numberStatus('成立于一九七九年三月二十号','Founded on March 20, 1979'),'check'));
console.log(n+' passed');
