const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createSupport} = require('../lib/noya-support.cjs');
test('a private complaint without an open ticket checks only the sender’s favorite and follows up by title',async t=>{
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'care-library-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const answers=[];
  let marked=false;
  const db=async q=>{
    if(q.startsWith('students?')) {assert.match(q,/telegram_id=eq.123&/);return [{id:'my-account'}];}
    if(q.startsWith('lessons?'))return [{id:'first',title:'Первый урок'}];
    if(q.startsWith('noya_material_state?')) {
      assert.match(q,/student_id=eq.my-account&material_type=eq.course&material_id=eq.first&/);
      return [{favorited:marked}];
    }
    return [];
  };
  const care=createSupport({db,env:{NOYA_SUPPORT_DIR:dir},send:async(id,r)=>answers.push(r.text),back:()=>[],cb:()=>({}),app:()=>({})});
  const say=text=>care(123,null,{text});
  assert.equal(await say('Привет, у меня не сохранился урок, не добавился в избранное'),true);
  assert.match(answers.at(-1),/название целиком/);
  await say('Первый урок');
  assert.match(answers.at(-1),/отметки «Избранное» пока нет/);
  marked=true;
  await say('проверить ещё раз');
  assert.match(answers.at(-1),/уже есть в избранном/);
});
