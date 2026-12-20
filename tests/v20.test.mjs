import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../bpath/index.html',import.meta.url),'utf8');
let fail=0; const eq=(name,got,want)=>{const g=JSON.stringify(got),w=JSON.stringify(want);
  if(g!==w){fail++;console.log('FAIL',name,'got',g,'want',w);}else console.log('PASS',name);};
// v20 rename: Ben approved 实时语音翻译 / Live Voice Translation (2026-12-20)
eq('title new name',html.includes('<title>实时语音翻译 Live Voice Translation</title>'),true);
eq('h1 new name',html.includes('<h1>实时语音翻译 Live Voice Translation</h1>'),true);
eq('apple icon title',html.includes('apple-mobile-web-app-title" content="实时语音翻译"'),true);
eq('old name gone',html.includes('即时字幕')||html.includes('Live Subtitles'),false);
eq('version >= v20',/v2026\.12\.20-(2[0-9]|[3-9][0-9])/.test(html),true);
console.log(fail?`\n${fail} FAILURES`:'\nALL PASS'); process.exit(fail?1:0);
