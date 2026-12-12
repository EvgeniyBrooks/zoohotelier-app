const test=require('node:test'),assert=require('node:assert/strict');
const {reminders}=require('../lib/noya-reminders.cjs');
const row={subscription_id:'abc',student_id:'member',telegram_id:123,price:2900,due_at:'2027-01-11T06:57:00Z',notice_day:'2027-01-09'};
function fixture({cancel=false,fail=false}={}){
 let claimed=false;const sent=[],marks=[];
 const db=async(path,opts)=>{
  if(opts?.method==='POST'){
   assert.match(opts.headers.Prefer,/ignore-duplicates/);
   if(claimed)return [];
   claimed=true;return [{}];
  }
  if(opts?.method==='PATCH')return marks.push(opts.body.state);
  if(path.includes('notice_day='))return [row];
  return cancel?[]:[row];
 };
 const run=(at='2027-01-09T07:00Z')=>reminders({db,now:()=>Date.parse(at),
  send:async(id,msg)=>{sent.push({id,msg});if(fail)throw Error('blocked');}}).sweep();
 return {run,sent,marks};
}
test('only once at two calendar days, Moscow daytime, even across restarts',async()=>{
 const f=fixture();
 for(const d of ['2027-01-04T08:00Z','2027-01-09T06:59Z','2027-01-10T08:00Z','2027-01-09T17:00Z'])await f.run(d);
 assert.equal(f.sent.length,0);
 await Promise.all([f.run(),f.run()]);await f.run();
 assert.deepEqual(f.marks,['sent']);assert.equal(f.sent.length,1);
 assert.equal(f.sent[0].id,123);assert.match(f.sent[0].msg.text,/11 января.*2\s?900 ₽/);
 assert.equal(f.sent[0].msg.reply_markup.inline_keyboard[0][0].callback_data,'noya:subscription');
});
test('cancellation before delivery suppresses notice',async()=>{
 const f=fixture({cancel:true});await f.run();assert.deepEqual(f.marks,['skipped']);assert.equal(f.sent.length,0);
});
test('ambiguous Telegram delivery is logged without duplicate sends',async()=>{
 const f=fixture({fail:true});await f.run();await f.run();assert.deepEqual(f.marks,['failed']);assert.equal(f.sent.length,1);
});
