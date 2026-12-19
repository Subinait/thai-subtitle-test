export class Pcm16 {
  constructor(rate,onFrame){
    if(!(rate>=16000&&rate<=192000))throw Error('sample-rate');
    this.step=rate/16000;this.left=this.step;this.sum=0;this.data=new DataView(new ArrayBuffer(3200));this.i=0;this.emit=onFrame;
  }
  reset(){this.left=this.step;this.sum=0;this.i=0;}
  push(pcm){
    for(const v of pcm){
      let rem=1;
      while(rem>1e-7){
        const n=Math.min(rem,this.left);this.sum+=n*v;this.left-=n;rem-=n;
        if(this.left<=1e-7){
          const s=Math.max(-1,Math.min(1,this.sum/this.step));
          this.data.setInt16(this.i*2,Math.round(s*(s<0?32768:32767)),true);this.i++;
          this.left=this.step;this.sum=0;
          if(this.i===1600){this.emit(this.data.buffer);this.data=new DataView(new ArrayBuffer(3200));this.i=0;}
        }
      }
    }
  }
}
