const test=require('node:test'), assert=require('node:assert/strict');
const {syncDates}=require('../lib/noya-billing.cjs');
const {checkSignature}=require('../lib/noya-prodamus');
const env={NOYA_PRODAMUS_FORM_URL:'https://demo.payform.ru/',NOYA_PRODAMUS_SECRET:'test',
 NOYA_PRODAMUS_ENABLE:'1',NOYA_PRODAMUS_SUBSCRIPTION_ID:'42',NEXT_PUBLIC_SUPABASE_URL:'https://db.example',SUPABASE_SERVICE_ROLE_KEY:'test'};
const job={subscription_id:'id',profile:'123',plan:'42',paid_at:'2026-12-12T06:58:24Z',target_at:'2027-01-12T06:58:24Z'};
for(const ok of [true,false])test('sync later date only, confirmed='+ok,async()=>{
 const calls=[];
 await syncDates(env,async(url,opts)=>{
  calls.push(url);
  if(opts.method==='GET')return {ok:true,json:async()=>[job,{...job,plan:'77'},{...job,target_at:'2027-01-11T06:58:24Z'}]};
  if(url.startsWith('https://demo.')){
   const {signature,...data}=Object.fromEntries(new URLSearchParams(opts.body));
   assert.ok(checkSignature(data,signature,'test'));
   assert.deepEqual(data,{subscription:'42',profile:'123',auth_type:'profile',date:'2027-01-12 09:58'});
   return {ok:true,text:async()=>ok?'success':'error'};
  }
  return {ok:true};
 },Date.parse(job.paid_at));
 assert.equal(calls.length,ok?3:2);
 assert.equal(calls[1],'https://demo.payform.ru/rest/setSubscriptionPaymentDate/');
});
test('never sync demo payments',async()=>syncDates({...env,NOYA_PRODAMUS_TEST_MODE:'1'},async()=>assert.fail()));
