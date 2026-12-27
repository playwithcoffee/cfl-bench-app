import {createDatabaseOwner} from './indexeddb/indexeddb.mjs';
export async function journal(name){
  const opened=await createDatabaseOwner().open({name,allowCreate:true,
    schema:{version:1,stores:[{name:'runs',indexes:[]}]} }).result;
  if(opened.kind!=='opened')throw Error(opened.code);
  const db=opened.database;
  async function read(key){
    const r=await db.readBatch(['runs'],[{store:'runs',key}]);
    if(r.kind!=='read')throw Error(r.code);
    return r.results[0].value;
  }
  async function write(key,value){
    const op=value===undefined?{store:'runs',kind:'delete',key}:{store:'runs',kind:'put',key,value};
    const r=await db.writeBatch(['runs'],[op]);
    if(r.kind!=='committed'&&await read(key)!==value)throw Error('journal '+r.code);
  }
  async function hash(text){
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),
      x=>x.toString(16).padStart(2,'0')).join('');
  }
  return {read,write,close:()=>db.close(),
    async put(key,data){
      const text=JSON.stringify(data),parts=Math.ceil(text.length/6000),digest=await hash(text);
      for(let i=0;i<parts;i++)await write(key+':'+digest+':'+i,text.slice(i*6000,i*6000+6000));
      await write(key,JSON.stringify({parts,digest}));
    },
    async remove(key){
      const meta=await read(key);
      if(!meta)return;
      const {parts,digest}=JSON.parse(meta);
      if(!Number.isInteger(parts)||parts<1||parts>512)throw Error('journal size');
      await write(key,undefined);
      for(let i=0;i<parts;i++)await write(key+':'+digest+':'+i,undefined);
    },
    async get(key){
      const meta=await read(key);
      if(!meta)return null;
      const {parts,digest}=JSON.parse(meta);
      if(!Number.isInteger(parts)||parts<1||parts>512)throw Error('journal size');
      let text='';
      for(let i=0;i<parts;i++)text+=await read(key+':'+digest+':'+i);
      if(await hash(text)!==digest)throw Error('journal integrity');
      return JSON.parse(text);
    }
  };
}
