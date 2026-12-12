class Mic extends AudioWorkletProcessor{
  constructor(){super();this.buf=new Float32Array(1024);this.pos=0;}
  process(inputs,outputs){
    const a=inputs[0]?.[0];
    if(a)for(const v of a){
      this.buf[this.pos++]=v;
      if(this.pos===1024){this.port.postMessage(this.buf,[this.buf.buffer]);this.buf=new Float32Array(1024);this.pos=0;}
    }
    outputs[0]?.[0]?.fill(0);
    return true;
  }
}
registerProcessor('mic-pcm-v3',Mic);
