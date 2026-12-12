'use strict';
const {verifyTelegram}=require('./noya-prodamus.js');

function config(env=process.env){
 const start=Date.parse(env.NOYA_WELCOME_START_AT);
 const video=env.NOYA_WELCOME_STREAM_ID;
 return Number.isFinite(start)&&/^[a-f0-9]{32}$/.test(video||'')?{start:new Date(start).toISOString(),video}:null;
}

async function rpc(name,body,env=process.env,fetcher=fetch){
 const key=env.SUPABASE_SERVICE_ROLE_KEY;
 const response=await fetcher(env.NEXT_PUBLIC_SUPABASE_URL+'/rest/v1/rpc/'+name,{
  method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},
  body:JSON.stringify(body),signal:AbortSignal.timeout(8000)
 });
 if(!response.ok)throw new Error('NOYA welcome database unavailable');
 const rows=await response.json();
 if(!Array.isArray(rows))throw new Error('Invalid NOYA welcome response');
 return rows[0]||null;
}

async function status(id,env=process.env,fetcher=fetch){
 const welcome=config(env);
 if(!welcome)return null;
 return rpc('noya_club_welcome_status',{p_telegram_id:id,p_start:welcome.start},env,fetcher);
}

async function pending(id,env,fetcher){
 const row=await status(id,env,fetcher);
 return Boolean(row&&!row.completed);
}

function identity(req,env=process.env){
 return verifyTelegram(req.body?.initData||req.headers['x-telegram-init-data'],env.NOYA_TELEGRAM_BOT_TOKEN||env.TELEGRAM_BOT_TOKEN);
}

module.exports={config,rpc,status,pending,identity};
