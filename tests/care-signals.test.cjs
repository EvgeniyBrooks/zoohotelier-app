const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const crypto=require('node:crypto');
const {observe,get}=require('../lib/noya-care-signals.cjs');
const {diagnose}=require('../lib/noya-care-diagnose.cjs');
test('a lesson lock is attributed only to its signed Telegram account',async()=>{
 const previous=process.env.NOYA_TELEGRAM_BOT_TOKEN;
 try{
  process.env.NOYA_TELEGRAM_BOT_TOKEN='care-test';
  const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:4456})});
  const key=crypto.createHmac('sha256','WebAppData').update('care-test').digest();
  p.set('hash',crypto.createHmac('sha256',key).update([...p].map(pair=>pair.join('=')).join('\n')).digest('hex'));
  const req={body:{action:'course_watch',initData:p.toString()},headers:{},query:{}},res=new EventEmitter();
  res.statusCode=423;observe(req,res,'stream-token');res.emit('finish');
  assert.equal(get(4456).at(-1).status,423);assert.deepEqual(get(4457),[]);
  const options={state:{},text:'не грузится урок',account:async()=>({status:'active'}),fetcher:async()=>({ok:true}),origin:'https://example.test'};
  assert.match(await diagnose({...options,id:4456}),/не открыл этот урок/);
  assert.match(await diagnose({...options,id:4457}),/не вижу запроса/);
 }finally{if(previous===undefined)delete process.env.NOYA_TELEGRAM_BOT_TOKEN;else process.env.NOYA_TELEGRAM_BOT_TOKEN=previous;}
});
