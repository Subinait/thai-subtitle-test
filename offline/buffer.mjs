// Ring buffer for audio frames captured before the ASR session is ready.
// Frames are 100ms mu-law chunks; cap 100 = 10s, oldest dropped on overflow
// so a slow connection can never grow memory or replay stale audio forever.
export class FrameBuffer{
  constructor(cap=100){this.cap=cap;this.frames=[];this.dropped=0;}
  push(frame){
    this.frames.push(frame);
    while(this.frames.length>this.cap){this.frames.shift();this.dropped++;}
  }
  get length(){return this.frames.length;}
  // Remove and return all frames in capture order.
  drain(){const out=this.frames;this.frames=[];return out;}
  clear(){this.frames=[];}
}
