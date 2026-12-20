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
export const SEGMENT_CAP=320;
export function capSegment(text){
  const t=collapseRepeats(text);
  return t.length>SEGMENT_CAP?t.slice(0,SEGMENT_CAP)+'…':t;
}
