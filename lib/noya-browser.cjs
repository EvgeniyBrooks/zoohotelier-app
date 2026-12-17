'use strict';
// Only the authenticated private bot handler can issue a code. Shared storage
// lets different Amvera replicas issue, consume and revoke the same session.
const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const ORIGIN='https://noya-club-joka13.msk1.amvera.tech';
const COOKIE='__Host-noya-session', MODE='__Host-noya-mode';
const CODE_MS=5*60000, SESSION_MS=12*3600000;
const members=new WeakMap();
const browserUser=value=>members.get(value);
const endpoints=new Set(['telegram-auth','club-diagnostic','club-lessons','club-progress','club-trial','club-journey',
 'club-video-token','club-members','club-shop','club-welcome','member-materials','stream-token','care-playback']);
const digest=s=>crypto.createHash('sha256').update(s).digest('hex');
const root=env=>env.NOYA_BROWSER_DIR||'/data/.noya-browser';
const random=()=>crypto.randomBytes(32).toString('base64url');
const mode=token=>digest('mode:'+token).slice(0,32);
const file=(dir,type,key)=>path.join(dir,type+'-'+digest(key));
const write=(name,record)=>fs.writeFile(name,JSON.stringify(record),{flag:'wx',mode:0o600});
async function read(name){
 try{return JSON.parse(await fs.readFile(name,'utf8'));}
 catch(e){if(e.code==='ENOENT'||e instanceof SyntaxError)return null;throw e;}
}
async function clean(dir,now){
 for(const name of await fs.readdir(dir)){
  if(!/^(code|session|used)-[0-9a-f]{64}$/.test(name))continue;
  const full=path.join(dir,name);
  const st=await fs.stat(full).catch(()=>null);
  if(st&&now-st.mtimeMs>(name.startsWith('session-')?SESSION_MS:CODE_MS)+60000)
   await fs.unlink(full).catch(()=>{});
 }
}
let nextClean=0;
async function issue(user,until,env=process.env,now=Date.now()){
 if(!Number.isSafeInteger(user.id)||user.id<=0||!(until>now))throw Error('Inactive member');
 const dir=root(env);
 await fs.mkdir(dir,{recursive:true,mode:0o700});
 if(now>=nextClean){nextClean=now+600000;clean(dir,now).catch(()=>{});}
 // 80 random bits. No code, bot credential or raw session token is stored.
 const code=crypto.randomBytes(10).toString('hex').toUpperCase();
 const profile={id:user.id};
 for(const key of ['first_name','last_name','username'])profile[key]=String(user[key]||'').slice(0,128);
 await write(file(dir,'code',code),{user:profile,until:Math.min(now+SESSION_MS,until),expires:now+CODE_MS});
 return code;
}
function cookie(req,key){
 const pair=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(key+'='));
 return pair?.slice(key.length+1)||'';
}
function sameSite(req){
 const h=req.headers;
 return (!h['sec-fetch-site']||h['sec-fetch-site']==='same-origin') &&
  (req.method==='GET'?(!h.origin||h.origin===ORIGIN):
  h.origin===ORIGIN&&/^application\/json(?:;|$)/i.test(h['content-type']||''));
}
function setSession(res,token,seconds){
 const flags='; Path=/; Secure; SameSite=Strict; Max-Age='+seconds;
 res.setHeader('Set-Cookie',[COOKIE+'='+token+flags+'; HttpOnly',MODE+'='+(token?mode(token):'')+flags]);
}
function sessionKey(req){
 const key=cookie(req,COOKIE);
 return /^[A-Za-z0-9_-]{43}$/.test(key)?key:null;
}
const failures=new Map();
function limited(req,now){
 const bucket=Math.floor(now/60000);
 const k=req.socket.remoteAddress;
 if(failures.get(k)?.bucket!==bucket)failures.set(k,{bucket,n:0});
 if(failures.size>4096)for(const [ip,item] of failures)if(item.bucket!==bucket)failures.delete(ip);
 return ++failures.get(k).n>300;
}
async function session(req,res,env=process.env,now=Date.now()){
 res.setHeader('Cache-Control','private, no-store');
 if(req.method!=='POST'||!sameSite(req))return res.status(403).json({error:'origin'});
 const dir=root(env),old=sessionKey(req);
 if(req.body?.action==='logout'){
  if(old)await fs.unlink(file(dir,'session',old)).catch(e=>{if(e.code!=='ENOENT')throw e;});
  setSession(res,'',0);
  return res.json({ok:true});
 }
 if(req.body?.action!=='login'||typeof req.body.code!=='string')return res.status(400).json({error:'code'});
 if(limited(req,now))return res.status(429).json({error:'wait'});
 const code=req.body.code.replace(/[\s-]/g,'').toUpperCase();
 const invalid=()=>res.status(401).json({error:'invalid'});
 if(!/^[A-F0-9]{20}$/.test(code))return invalid();
 // Atomic move guarantees only one concurrent redemption, even during a rollout.
 const used=file(dir,'used',random());
 try{await fs.rename(file(dir,'code',code),used);}
 catch(e){if(e.code==='ENOENT')return invalid();throw e;}
 const grant=await read(used);
 await fs.unlink(used);
 if(!(grant?.expires>now&&grant.until>now))return invalid();
 const token=random();
 await write(file(dir,'session',token),{user:grant.user,expires:grant.until});
 if(old)await fs.unlink(file(dir,'session',old)).catch(e=>{if(e.code!=='ENOENT')throw e;});
 setSession(res,token,Math.ceil((grant.until-now)/1000));
 return res.json({ok:true});
}
// A browser marker has no authority by itself. Only a server-created object
// can match the WeakMap. Never mint or expose synthetic Telegram initData.
async function attach(req,endpoint,env=process.env,now=Date.now()){
 const marker=req.method==='GET'?req.headers['x-telegram-init-data']:req.body?.initData;
 if(typeof marker!=='string'||!marker.startsWith('browser:'))return true;
 const key=sessionKey(req);
 if(!key||marker!=='browser:'+mode(key)||!endpoints.has(endpoint)||!sameSite(req)||
    req.query?.noyaBilling||req.query?.noyaWebhook||req.query?.admin)return false;
 const record=await read(file(root(env),'session',key));
 if(!record||!(record.expires>now)||!Number.isSafeInteger(record.user?.id))return false;
 const verified=Object.freeze(Object.create(null));
 members.set(verified,Object.freeze(record.user));
 if(req.method==='GET')req.headers['x-telegram-init-data']=verified;
 else req.body.initData=verified;
 return true;
}
module.exports={issue,session,attach,browserUser,ORIGIN};
