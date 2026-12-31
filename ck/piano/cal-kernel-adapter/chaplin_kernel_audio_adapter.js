
// Independent opt-in audio owner. Never borrows NativeContext's scoped sample graph.
const registrations=new WeakMap(), resumes=new WeakMap();
export class WorkletContext {
  constructor({context=null,latencyHint="interactive",renderSizeHint="hardware"}={}){
    this.context=context;
    this.owned=!context;
    this.options={latencyHint,renderSizeHint};
    this.disposed=false;
  }
  async activate(){
    if(this.disposed)throw Error("disposed");
    if(!this.context){
      const C=globalThis.AudioContext||globalThis.webkitAudioContext;
      try {this.context=new C(this.options);}
      catch {this.context=new C({latencyHint:this.options.latencyHint});}
    }
    const ctx=this.context;
    if(ctx.state!=="running"){
      if(!resumes.has(ctx)){
        const pending=Promise.resolve(ctx.resume()).finally(()=>resumes.delete(ctx));
        resumes.set(ctx,pending);
      }
      await resumes.get(ctx);
    }
    if(this.disposed||ctx.state!=="running")throw Error("audio inactive");
    return ctx;
  }
  async attachWorklet(moduleUrl,processorName,options){
    const ctx=await this.activate();
    if(!registrations.has(ctx))registrations.set(ctx,new Map());
    const modules=registrations.get(ctx);
    const url=new URL(moduleUrl,globalThis.location?.href).href;
    if(!modules.has(url)){
      const pending=ctx.audioWorklet.addModule(url).catch(e=>{modules.delete(url);throw e;});
      modules.set(url,pending);
    }
    await modules.get(url);
    if(this.disposed||ctx.state!=="running")throw Error("audio inactive");
    const node=new AudioWorkletNode(ctx,processorName,options);
    try {node.connect(ctx.destination);return node;}
    catch(e){node.disconnect();node.port.close();throw e;}
  }
  currentTime(){return this.context?.currentTime??0;}
  async dispose(){
    if(this.disposed)return;
    this.disposed=true;
    if(this.owned&&this.context&&this.context.state!=="closed")await this.context.close();
  }
}

export class ChaplinKernelAudioAdapter {
  constructor({nativeContext=null,...options}={}){
    this.owner=nativeContext??new WorkletContext(options);
    this.owned=!nativeContext;
  }
  activate(){return this.owner.activate();}
  attachWorklet(url,name,options){return this.owner.attachWorklet(url,name,options);}
  currentTime(){return this.owner.currentTime();}
  async dispose(){if(this.owned)await this.owner.dispose();}
}
