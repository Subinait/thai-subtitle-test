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
