'use strict';
// One-off migration. Only the 26 reviewed, published course assets may change.
const {createHash}=require('node:crypto');
const site='noya-club-joka13.msk1.amvera.tech';
const player='https://customer-9y0wom20nneqpu4g.cloudflarestream.com/';
const expected='3806699971bbd7d85041112907399bf391323ccc01a6a7cb249b2d8bd345aa92';
const report={checked:0,protected:0,played:0,failed:0,stage:'start'};
async function run(){
 const {NEXT_PUBLIC_SUPABASE_URL:base,SUPABASE_SERVICE_ROLE_KEY:key,CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token}=process.env;
 if(!base||!key||!account||!token)return;
 async function cf(uid,body){
   const r=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+'/stream/'+uid,{
     method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
     body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(12000)});
   const result=await r.json();
   if(!r.ok||!result.success){report.http=r.status;throw Error('Stream API');}
   return result.result;
 }
 report.stage='catalog';
 const rows=await fetch(base+'/rest/v1/lessons?select=video_url&is_published=eq.true',{headers:{apikey:key,Authorization:'Bearer '+key},signal:AbortSignal.timeout(12000)}).then(r=>r.json());
 const ids=rows.map(x=>x.video_url).sort();
 if(ids.length!==26||createHash('sha256').update(ids.join(',')).digest('hex')!==expected)throw Error('Unexpected catalog');
 report.stage='stream';
 const headers={Origin:'https://'+site,Referer:'https://'+site+'/'};
 async function probe(url){
   const r=await fetch(url,{headers,signal:AbortSignal.timeout(10000)});
   if(!r.ok){report.playHttp=r.status;throw Error('Playback');}
   return r.text();
 }
 async function check(uid){
   const info=await cf(uid);
   report.checked++;
   if(info.uid!==uid||info.allowedOrigins?.some(o=>o!==site))throw Error('Unexpected asset');
   const saved=info.requireSignedURLs&&info.allowedOrigins?.includes(site)?info:
     await cf(uid,{uid,requireSignedURLs:true,allowedOrigins:[site]});
   if(!saved.requireSignedURLs||!saved.allowedOrigins?.includes(site))throw Error('Settings');
   report.protected++;
   const signed=await cf(uid+'/token',{exp:Math.floor(Date.now()/1000)+300,downloadable:false});
   const prefix=player+encodeURIComponent(signed.token);
   for(const delay of [1500,5000]){
     await new Promise(resolve=>setTimeout(resolve,delay));
     try{
       const manifest=await probe(prefix+'/manifest/video.m3u8');
       const iframe=await probe(prefix+'/iframe');
       if(manifest.startsWith('#EXTM3U')&&/<html/i.test(iframe)){report.played++;return;}
     }catch{}
   }
   throw Error('Playback');
 }
 try{await check(ids[0]);}catch{report.failed++;report.stage='pilot-failed';return;}
 const queue=ids.slice(1);
 await Promise.all(Array.from({length:4},async()=>{
   while(queue.length)try{await check(queue.shift());}catch{report.failed++;}
 }));
 report.stage='done';
}
module.exports={report,run};
