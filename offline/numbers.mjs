// Critical-number guard: detect numerals in zh/en text, parse values where
// possible, and flag segments so a silently mis-heard price/floor is visible.
// Pure functions, no DOM — unit-tested with node.
const ZH_DIGIT={零:0,〇:0,一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
const ZH_UNIT={十:10,百:100,千:1000,万:10000,亿:100000000};
const ZH_CHARS='零〇一二两三四五六七八九十百千万亿点';
const ZH_MEASURE='楼元个份人天次年月日号点分秒块毛角斤公里米层间桌号位名只条张本台辆套';
// 一/两 alone is often not a number (一起/一般/一下); only count it before a measure word.
// C-26: 一 + generic classifier (一个主讲人/一位老师) is an indefinite article,
// not quantity 1 — translations rightly drop it, so it must not
// count or highlight. True quantities still count: 一百/一千 (longer runs),
// 第一 (ordinal), 一楼/一号/一点/一块 (measure not in this set). 两 always
// counts (两个人 = 2, a real count the translation must keep).
const ZH_INDEFINITE='个位名只条张本台辆套间桌份';
function parseZh(s){
  if(!s)return null;
  if(s.includes('点')){const[a,b]=s.split('点');const ai=parseZh(a);
    if(ai===null||!/^[零〇一二两三四五六七八九]+$/.test(b||''))return null;
    return ai+Number('0.'+[...b].map(c=>ZH_DIGIT[c]).join(''));}
  // Bare digit string (phone/room style): 一二三 -> 123
  if(/^[零〇一二两三四五六七八九]{2,}$/.test(s))return Number([...s].map(c=>ZH_DIGIT[c]).join(''));
  let total=0,section=0,digit=null,seen=false;
  for(const c of s){
    if(c in ZH_DIGIT){digit=ZH_DIGIT[c];seen=true;}
    else if(c==='十'||c==='百'||c==='千'){section+=(digit??1)*ZH_UNIT[c];digit=null;seen=true;}
    else if(c==='万'||c==='亿'){section+=digit??0;total+=(section||1)*ZH_UNIT[c];section=0;digit=null;seen=true;}
    else return null;
  }
  return seen?total+section+(digit??0):null;
}
const EN_DIGIT={zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19};
const EN_TEN={twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
const EN_SCALE={hundred:100,thousand:1000,million:1000000,billion:1000000000};
function parseEn(words){
  let total=0,section=0,seen=false;
  for(const w of words){
    if(w in EN_DIGIT){section+=EN_DIGIT[w];seen=true;}
    else if(w in EN_TEN){section+=EN_TEN[w];seen=true;}
    else if(w==='hundred'){section=(section||1)*100;seen=true;}
    else if(w in EN_SCALE){total+=(section||1)*EN_SCALE[w];section=0;seen=true;}
    else if(w==='and'||w==='point'){/* tolerated inside a numeral run */}
    else return null;
  }
  return seen?total+section:null;
}
// Returns [{text,start,end,value}] — value null when detected but unparsable.
// Clock times (3:00 PM, 15:30) are ONE entry: value=hour, minute/second
// carried separately so numberStatus can ignore padded :00 minutes.
export function findNumbers(text){
  const t=text||'',out=[];
  const push=(start,end,value,extra)=>{if(end>start)out.push({text:t.slice(start,end),start,end,value,...extra});};
  const timeSpans=[];
  for(const m of t.matchAll(/(?<![0-9:])([0-9]{1,2}):([0-9]{2})(?::([0-9]{2}))?(?![0-9:])/g)){
    const h=Number(m[1]),min=Number(m[2]),sec=m[3]?Number(m[3]):null;
    if(h>23||min>59||(sec!==null&&sec>59))continue;
    timeSpans.push([m.index,m.index+m[0].length]);
    push(m.index,m.index+m[0].length,h,{minute:min,second:sec});
  }
  // Arabic digits, with grouping commas and decimals
  for(const m of t.matchAll(/[0-9][0-9,]*(?:\.[0-9]+)?/g)){
    if(timeSpans.some(([a,b])=>m.index>=a&&m.index<b))continue;
    const norm=m[0].replace(/,/g,'');
    push(m.index,m.index+m[0].length,Number(norm));
  }
  // Chinese numeral runs
  for(const m of t.matchAll(new RegExp(`[${ZH_CHARS}]+`,'g'))){
    const s=m[0];
    if(s.length===1&&(s==='一'||s==='两')){
      const next=t[m.index+1]||'';
      if(!ZH_MEASURE.includes(next))continue;
      if(s==='一'&&ZH_INDEFINITE.includes(next)&&t[m.index-1]!=='第')continue;
    }
    if(s==='万'||s==='亿')continue; // 万一 / 亿 as plain word fragments
    push(m.index,m.index+s.length,parseZh(s));
  }
  // English numeral word runs
  {const words=[...t.matchAll(/[A-Za-z]+(?:-[A-Za-z]+)*/g)];
   let run=[];
   const flush=()=>{if(run.length){const flat=run.flatMap(r=>r.text.toLowerCase().split('-'));
      push(run[0].index,run[run.length-1].index+run[run.length-1].text.length,parseEn(flat));run=[];}};
   for(const m of words){
     const parts=m[0].toLowerCase().split('-');
     if(parts.every(p=>p in EN_DIGIT||p in EN_TEN||p in EN_SCALE||p==='and'||p==='point')&&parts.some(p=>p in EN_DIGIT||p in EN_TEN||p in EN_SCALE))
       run.push({text:m[0],index:m.index});
     else flush();
   }
   flush();}
  return out.sort((a,b)=>a.start-b.start);
}
// Comparison values: clock time expands to canonical hour (13-23 -> 1-11, so
// 15:00 = 3 PM) plus minute/second only when non-zero (padded :00 is
// not a number the speaker said). Half-hour clock words count as 30 minutes.
function compareValues(text){
  const t=text||'',vals=[];
  for(const n of findNumbers(text)){
    if(n.value===null)return null;
    if(n.minute!=null){
      vals.push(n.value>=13?n.value-12:n.value);
      if(n.minute>0)vals.push(n.minute);
      if(n.second>0)vals.push(n.second);
    }else{
      const before=t.slice(0,n.start),after=t.slice(n.end);
      const be=/(佛历|B\.E\.)\s*$/.test(before)||/^\s*B\.E\./.test(after);
      vals.push(be&&Number.isInteger(n.value)&&n.value>2000&&n.value<3000?n.value-543:n.value);
    }
  }
  if(/点半|half past/i.test(t))vals.push(30);
  // Month names carry the month number (三月 = March).
  const EN_MONTH={january:1,february:2,march:3,april:4,june:6,july:7,august:8,september:9,october:10,november:11,december:12};
  const low=t.toLowerCase();
  for(const[m,v]of Object.entries(EN_MONTH))if(new RegExp(`\\b${m}\\b`).test(low))vals.push(v);
  if(/\bmay\s+\d|\d\s+may\b|\bin may \d/i.test(t))vals.push(5);
  return vals;
}
// 'none' | 'check' (numbers present, agree or unparsable) | 'mismatch'
export function numberStatus(src,dst){
  const a=findNumbers(src),b=dst==null?[]:findNumbers(dst);
  if(!a.length&&!b.length&&!/点半|half past/i.test((src||'')+(dst||'')))return'none';
  if(dst==null)return'check';
  const va=compareValues(src),vb=compareValues(dst);
  if(va===null||vb===null)return'check';
  const key=xs=>xs.sort((x,y)=>x-y).join(',');
  return key(va)===key(vb)?'check':'mismatch';
}
