'use strict';
const crypto=require('node:crypto');
const origin='https://noya-club-joka13.msk1.amvera.tech';
const cookie='__Host-noya-receipt';
const code=/^[A-Za-z0-9_-]{43}$/;
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const activation=key=>crypto.createHash('sha256').update('noya:activate:v1:'+key).digest('base64url');
const requests=new Map();

function requireWeb(req){
 const h=req.headers||{};
 if(h.origin!==origin||!/^application\/json(?:;|$)/i.test(h['content-type']||'')||
    (h['sec-fetch-site']&&h['sec-fetch-site']!=='same-origin')||req.body?.initData||h['x-telegram-init-data']){
  throw Object.assign(Error('Invalid site request'),{status:403});
 }
}

function throttle(req){
 // Keep the public checkout bounded, without retaining contact details or addresses.
 const source=(req.headers['x-real-ip']||String(req.headers['x-forwarded-for']||'').split(',').pop()||req.socket?.remoteAddress||'').trim();
 const key=hash(source),now=Date.now();
 if(requests.size>4000)for(const [id,val] of requests)if(val.until<=now)requests.delete(id);
 const last=requests.get(key);
 if(!last||last.until<=now){
  if(requests.size>8000)throw Object.assign(Error('Checkout busy'),{status:429});
  requests.set(key,{until:now+60000,count:1});
 }else if(++last.count>12)throw Object.assign(Error('Checkout busy'),{status:429});
}

function storedKey(req){
 const value=String(req.headers?.cookie||'').split(';').map(pair=>pair.trim()).find(item=>item.startsWith(cookie+'='));
 const key=value?.slice(cookie.length+1);
 return code.test(key||'')?key:'';
}
function remember(res,key){
 res.setHeader('Set-Cookie',cookie+'='+key+'; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax');
}

async function status(req,res,rows,returned){
 const key=returned===undefined?storedKey(req):returned;
 if(!key||typeof key!=='string'||!code.test(key))return {receipt:'none'};
 const token=activation(key);
 const [order]=await rows('noya_web_orders?select=profile_id,claimed_at&ticket_hash=eq.'+hash(token)+'&limit=1');
 if(!order)return {receipt:'none'};
 if(returned!==undefined)remember(res,key);
 if(order.claimed_at)return {receipt:'linked'};
 if(!order.profile_id)return {receipt:'pending'};
 return {receipt:'paid',activation:token};
}

async function reserve(rows,order,product,amount){
 const key=crypto.randomBytes(32).toString('base64url');
 const [row]=await rows('noya_web_orders?select=order_num',{
  method:'POST',headers:{Prefer:'return=representation'},
  body:JSON.stringify({order_num:order,ticket_hash:hash(activation(key)),provider_plan_id:product,price_rub:amount})
 });
 if(row?.order_num!==order)throw Object.assign(Error('Web order unavailable'),{status:502});
 // No payer data in a URL. The fragment stays in the browser. The return
 // address alone cannot create a subscription or stand in for a payment.
 return {key,urlReturn:origin+'/join',urlSuccess:origin+'/join?paid=1#receipt='+key};
}

async function claim(initData,user,rows){
 // The signed launch parameter must come from this Telegram session.
 const launch=new URLSearchParams(initData).get('start_param')||'';
 if(!/^paid_[A-Za-z0-9_-]{43}$/.test(launch))return {receipt:'invalid'};
 const [row]=await rows('rpc/noya_web_claim',{
  method:'POST',body:JSON.stringify({p_hash:hash(launch.slice(5)),p_telegram_id:user.id,
    p_first:user.first_name,p_last:user.last_name,p_username:user.username})
 });
 if(!row?.result)throw Object.assign(Error('Cannot verify web payment'),{status:502});
 return {receipt:row.result};
}
module.exports={requireWeb,throttle,remember,storedKey,status,reserve,claim};
