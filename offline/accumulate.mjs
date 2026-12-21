// Accumulate ASR/translation segments into one paragraph per listening session.
// Jiang speaks English with pauses; each pause used to become its own card and
// the sentence fragmented. Segments now append into a single session box.
export function joinSegments(existing, segment){
  const seg=(segment||'').trim();
  if(!seg)return existing||'';
  const cur=(existing||'').trimEnd();
  if(!cur)return seg;
  // ASR sometimes repeats the tail as its own fragment (e.g. final word again,
  // no sentence punctuation). Skip it instead of duplicating inside the box.
  // A repeated full sentence (ends with punctuation) is kept: it may be real.
  if(!/[。！？.!?…]$/.test(seg)&&cur.endsWith(seg))return cur;
  // English/Latin segments need a space between them; Chinese and Thai
  // segments join directly with no extra space.
  const needSpace=/[A-Za-z0-9]$/.test(cur)&&/^[A-Za-z0-9]/.test(seg)
    ||/[.!?]$/.test(cur)&&/^[A-Za-z]/.test(seg);
  return cur+(needSpace?' ':'')+seg;
}

// ASR hallucination guard (2026-12-19 field failure): under echo/noise the
// recognizer emitted one Thai phrase repeated ~50x in a single final,
// filling the screen and breaking translation. Collapse consecutive repeats
// of the same word-group down to one copy plus an ellipsis marker.
export function collapseRepeats(text){
  let t=(text||'').trim();
  if(t.length<24)return t;
  // Word-group repeats (Thai/English have spaces): find a run where the same
  // k-word group repeats 3+ times consecutively, keep one group.
  const words=t.split(/\s+/);
  if(words.length>=9){
    const out=[];let i=0;
    while(i<words.length){
      let collapsed=false;
      for(let k=1;k<=6&&i+3*k<=words.length;k++){
        const group=words.slice(i,i+k).join(' ');
        let reps=1;
        while(i+(reps+1)*k<=words.length&&words.slice(i+reps*k,i+(reps+1)*k).join(' ')===group)reps++;
        if(reps>=3){out.push(group,'…');i+=reps*k;collapsed=true;break;}
      }
      if(!collapsed){out.push(words[i]);i++;}
    }
    t=out.join(' ');
  }
  // Character-level repeats with no spaces (Chinese / spaceless Thai runs).
  t=t.replace(/(.{4,40}?)(?:\s*\1){2,}/g,'$1 …');
  return t;
}

// True when text is mostly the same phrase repeated (hallucination signature),
// judged by how much collapsing shrinks it.
export function isRepetitive(text){
  const t=(text||'').trim();
  if(t.length<60)return false;
  return collapseRepeats(t).length<t.length*0.45;
}

// New-paragraph rule (C-22, Ben 2026-12-20): v10 accumulate fixed sentence
// fragmentation but overshot — speech resumed after a long pause kept
// appending to the old box. Balance: backend endpointing already splits at
// 1.5s silence, so finals arrive after ordinary thinking pauses too; only a
// gap well beyond that means "new paragraph". Gap is measured from the
// previous final's arrival to the first partial of the new utterance
// (speech start, not its final, so sentence length cannot inflate the gap).
// 6s: short pauses stay in the paragraph, a real stop-and-resume rolls a
// fresh box. Tunable here in one place.
export const NEW_PARAGRAPH_GAP_MS=6000;
export function shouldStartNewParagraph({hasContent,lastFinalAt,speechStartAt,pending=0}){
  if(!hasContent||!lastFinalAt||!speechStartAt)return false;
  if(pending>0)return false; // translations still landing in the old box
  return speechStartAt-lastFinalAt>NEW_PARAGRAPH_GAP_MS;
}

// Hard cap for one displayed segment so a runaway final cannot fill the screen.
// 640 (was 320): a fast native-speaker lecture sentence can legitimately run
// past 320 chars; truncating it dropped content. Display overflow is handled
// by box rolling/pruning below, not by cutting the sentence.
export const SEGMENT_CAP=640;

// Continuous lecture stream (Ben 2026-12-21): segments flow one after another,
// nobody stops the mic or clears the screen by hand. Keep only the most
// recent boxes; once the screen fills, the oldest box is deleted and the
// stream rolls on. Pure logic here so it is unit-testable without a DOM.
export const MAX_RETAINED_BOXES=4;
export const BOX_CHAR_LIMIT=170;
// A box is full when its text would fill roughly half the subtitle viewport
// at big-screen type size; the next sentence then starts a fresh box.
export function isBoxFull({srcLen=0,dstLen=0,entryH=0,viewH=0}={}){
  if(srcLen>BOX_CHAR_LIMIT||dstLen>BOX_CHAR_LIMIT)return true;
  return viewH>0&&entryH>viewH*0.52&&srcLen>50;
}
// How many oldest boxes to delete now. Segment flow (Ben 2026-12-21): a
// segment may fill the screen; new content then clears the old screenful
// and rolls on. So content is kept to about one screenful: delete oldest
// boxes until what remains fits the viewport (plus the count cap). The
// current (last) box is never deleted, even if it alone overflows.
export function pruneCount({count=0,totalH=0,viewH=0,heights=null}={}){
  if(count<=1)return 0;
  let n=0,remaining=count,h=totalH;
  while(remaining>1&&(remaining>MAX_RETAINED_BOXES||(viewH>0&&h>viewH*1.05))){
    h-=heights?.[n]||0;n++;remaining--;
    if(!heights&&viewH>0&&h>viewH*1.05&&remaining<=MAX_RETAINED_BOXES)break; // unknown heights: one step, caller remeasures
  }
  return Math.min(n,count-1);
}
export function capSegment(text){
  const t=collapseRepeats(text);
  return t.length>SEGMENT_CAP?t.slice(0,SEGMENT_CAP)+'…':t;
}

// Punctuation normalisation (Ben 2026-12-21: 英译中标点没按逻辑).
// Semantic placement (where commas go) is the translation model's job via
// the backend prompt; this layer fixes format deterministically: full-width
// Chinese punctuation, no stray spaces, no doubled marks, a proper terminal
// mark on finals (？ for questions, 。 otherwise), trailing commas closed.
export function normalizePunct(text,target='zh',final=true){
  let t=(text||'').trim();
  if(!t)return t;
  if(target==='zh'){
    t=t.replace(/(?<=[\u3400-\u9fff])\.(?![0-9])/g,'。')
       .replace(/(?<=[\u3400-\u9fff]),(?![0-9])/g,'，')
       .replace(/(?<=[\u3400-\u9fff])\?/g,'？')
       .replace(/(?<=[\u3400-\u9fff])!/g,'！')
       .replace(/(?<=[\u3400-\u9fff]);/g,'；')
       .replace(/(?<=[\u3400-\u9fff]):(?![0-9])/g,'：');
    t=t.replace(/\s+([，。？！；：、])/g,'$1')
       .replace(/([，。？！；：、])\s+(?=[\u3400-\u9fff])/g,'$1')
       .replace(/([，。？！；：、])\1+/g,'$1')
       .replace(/，([。？！])/g,'$1')
       .replace(/([？！])。/g,'$1')
       .replace(/^[，。？！；：、]+/,'');
    if(final){
      t=t.replace(/[，、；：]+$/,'。');
      if(!/[。？！…]$/.test(t)){
        const q=/(吗|呢|什么|为什么|怎么|怎样|是否|有没有|请问|哪[里个些]|谁|多少|几[个天年月日])[^。？！]*$/.test(t);
        t+=q?'？':'。';
      }
    }
    return t;
  }
  if(target==='en'){
    t=t.replace(/。/g,'.').replace(/，/g,',').replace(/？/g,'?').replace(/！/g,'!')
       .replace(/；/g,';').replace(/：/g,':').replace(/、/g,', ')
       .replace(/\s+([,.?!;:])/g,'$1')
       .replace(/([,.?!;:])(?=[A-Za-z])/g,'$1 ')
       .replace(/([,.?!;:])\1+/g,'$1')
       .replace(/,([.?!])/g,'$1').replace(/^[,;:.?!]+/,'');
    if(final){
      t=t.replace(/[,;:]+$/,'.');
      const q=/^(who|what|when|where|why|how|is|are|do|does|did|can|could|would|should)\b/i.test(t);
      if(q&&t.endsWith('.'))t=t.slice(0,-1)+'?';
      if(!/[.?!…]$/.test(t))t+=q?'?':'.';
    }
    return t;
  }
  return t;
}
