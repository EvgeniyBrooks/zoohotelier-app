'use strict';
const {verifyTelegram}=require('./noya-prodamus.js');
const recent=new Map();
const ttl=20*60*1000;
function record(id,kind,status,label=''){
 const key=String(id),at=Date.now();
 const events=get(key).slice(-39);
 events.push({kind,status,label,at});
 recent.delete(key);recent.set(key,events);
 if(recent.size>5000)recent.delete(recent.keys().next().value);
}
function get(id){return (recent.get(String(id))||[]).filter(e=>e.at>Date.now()-ttl);}
function identity(req){return verifyTelegram(req.body?.initData||req.headers['x-telegram-init-data'],process.env.NOYA_TELEGRAM_BOT_TOKEN).id;}
function observe(req,res,endpoint){
 const action=req.body?.action||'';
 const watch=endpoint==='club-video-token'||endpoint==='stream-token'&&/^(live|training|puppy|podcast|course)_watch$/.test(action);
 const home=['club-lessons','club-trial','telegram-auth'].includes(endpoint)&&!req.query.noyaBilling&&!req.body?.action;
 if(!watch&&!home)return;
 let id;try{id=identity(req);}catch{return;}
 const names={puppy_watch:'Выбор щенка',training_watch:'Поощрение и наказание',podcast_watch:'Подкаст',live_watch:'Прямой эфир'};
 res.once('finish',()=>record(id,watch?'video':'home',res.statusCode,names[action]||''));
}
function report(req,res){
 if(req.method!=='POST')return res.status(405).json({ok:false});
 let id;try{id=identity(req);}catch{return res.status(401).json({ok:false});}
 const event=req.body?.event;
 if(!['player_error','player_playing','sdk_error'].includes(event))return res.status(400).json({ok:false});
 record(id,'player',event);return res.status(200).json({ok:true});
}
module.exports={observe,report,get};
