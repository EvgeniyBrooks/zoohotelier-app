const {test}=require('node:test');
const assert=require('node:assert/strict');
test('admin screen no longer creates or copies unpaid entry links',()=>{
 const html=require('fs').readFileSync(require('path').join(__dirname,'../club.html'),'utf8');
 assert.doesNotMatch(html,/makeNoyaTrialCampaign|startapp=trial_/);
});
