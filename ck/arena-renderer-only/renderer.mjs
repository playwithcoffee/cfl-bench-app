// Private game renderer: native WebGPU; not the installed Kernel presentation API.
export async function createRenderer(canvas){
 const need=(ok,n)=>{if(!ok)throw Error(n)};
 if(!navigator.gpu)return (await import('./fallback.mjs')).software(canvas);
 const adapter=await navigator.gpu.requestAdapter().catch(()=>null);if(!adapter)return (await import('./fallback.mjs')).software(canvas);
 const device=await adapter.requestDevice();let fault=null,closed=false,frames=0;
 device.addEventListener('uncapturederror',e=>{fault=e.error.message});
 device.lost.then(x=>{if(!closed)fault=x.reason});
 const context=canvas.getContext('webgpu'),format=navigator.gpu.getPreferredCanvasFormat();
 need(context&&['rgba8unorm','bgra8unorm'].includes(format),'CANVAS_FORMAT');
 canvas.width=320;canvas.height=240;
 context.configure({device,format,alphaMode:'opaque',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
 const shader=device.createShaderModule({code:`
 struct O {@builtin(position) pos:vec4f,@location(0) color:vec4f};
 @vertex fn vs(@location(0) p:vec2f,@location(1) c:vec4f)->O {var o:O;o.pos=vec4f(p,0,1);o.color=c;return o;}
 @fragment fn fs(o:O)->@location(0) vec4f{return o.color;}`});
 const pipeline=await device.createRenderPipelineAsync({layout:'auto',vertex:{module:shader,entryPoint:'vs',buffers:[{arrayStride:24,attributes:[{shaderLocation:0,offset:0,format:'float32x2'},{shaderLocation:1,offset:8,format:'float32x4'}]}]},fragment:{module:shader,entryPoint:'fs',targets:[{format}]},primitive:{topology:'triangle-list'}});
 const data=new Float32Array(58*6*6),vertices=device.createBuffer({size:data.byteLength,usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
 const read=device.createBuffer({size:4,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
 const coins=[1,3,23,44,40],walls=[10,18,29,37];
 async function draw(s,witness=false){
  need(!closed&&!fault&&frames<100,'RENDER_LIMIT_OR_FAULT');let n=0;
  const rect=(x,y,w,h,c)=>{
   for(const [u,v] of [[x,y],[x+w,y],[x,y+h],[x,y+h],[x+w,y],[x+w,y+h]]){
    need(n+6<=data.length,'VERTEX_LIMIT');data.set([u/160-1,1-v/120,...c],n);n+=6;
   }
  };
  for(let y=0;y<6;y++)for(let x=0;x<8;x++)rect(x*40+1,y*40+1,38,38,[.07,.13,.20,1]);
  for(const p of walls)rect(p%8*40+3,Math.floor(p/8)*40+3,34,34,[.35,.42,.50,1]);
  coins.forEach((p,i)=>{if(!(s.coins&(1<<i)))rect(p%8*40+14,Math.floor(p/8)*40+14,12,12,[1,.8,0,1])});
  rect(s.x*40+9,s.y*40+9,22,22,[0,1,1,1]);
  device.queue.writeBuffer(vertices,0,data,0,n);
  const texture=context.getCurrentTexture(),encoder=device.createCommandEncoder(),pass=encoder.beginRenderPass({colorAttachments:[{view:texture.createView(),clearValue:{r:.03,g:.05,b:.08,a:1},loadOp:'clear',storeOp:'store'}]});
  pass.setPipeline(pipeline);pass.setVertexBuffer(0,vertices);pass.draw(n/6);pass.end();
  if(witness)encoder.copyTextureToBuffer({texture,origin:[s.x*40+20,s.y*40+20,0]},{buffer:read},{width:1,height:1});
  device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();++frames;
  let pixel=null;
  if(witness){await read.mapAsync(GPUMapMode.READ);try{const off=0;pixel=Array.from(new Uint8Array(read.getMappedRange(),off,4));}finally{read.unmap()}
    need(JSON.stringify(pixel)===JSON.stringify(format==='bgra8unorm'?[255,255,0,255]:[0,255,255,255]),'PLAYER_PIXEL');
  }
  need(!fault,'GPU_ERROR');return {frame:frames,vertices:n/6,format,pixel,width:320,height:240};
 }
 async function close(){need(!closed,'RENDER_CLOSED');await device.queue.onSubmittedWorkDone();closed=true;vertices.destroy();read.destroy();context.unconfigure();device.destroy();return {frames,vertexBytes:data.byteLength,readbackBytes:4,logicalRetired:true,physicalReclaim:'not_established',fault}}
 return {draw,close};
}
