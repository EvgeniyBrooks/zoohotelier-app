'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const code=fs.readFileSync('assets/course-player.js','utf8');
test('lesson page parses and has no automatic completion',()=>{
 const html=fs.readFileSync('index.html','utf8');
 for(const [,js] of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g))new vm.Script(js);
 assert.doesNotMatch(html,/90%|setupAutomaticLessonCompletion|sdk.latest/);
 assert.match(html,/course-manual-complete/);
});
function create(native=true){
 let timer,requests=0;
 const box={isConnected:true,parentElement:{},replaceChildren(){this.child=null},append(node){this.child=node}};
 const button={},status={},window={};
 const document={getElementById:id=>({'course-video-player':box,'course-switch':button,'course-watch-status':status})[id],
 createElement:tag=>({tag,setAttribute(k,v){this[k]=v},removeAttribute(){},pause(){},load(){},canPlayType:()=>native?'maybe':''}),
 head:{append(s){s.onerror()}}};
 vm.runInNewContext(code,{window,document,MutationObserver:class{observe(){}},setTimeout(fn){timer=fn},clearTimeout(){timer=null}});
 window.mountCoursePlayer('test.invalid',async()=>({token:'signed-'+(++requests)}));
 return {box,button,timeout:()=>timer?.()};
}
test('native playback uses signed HLS, manual switch refreshes token, stale errors ignored',async()=>{
 const {box,button,timeout}=create();
 await tick();
 const video=box.child;
 assert.match(video.src,/signed-1\/manifest\/video.m3u8/);
 assert.match(video.controlslist,/nodownload/);
 video.onloadedmetadata(); timeout();
 assert.equal(box.child,video);
 await button.onclick();
 assert.match(box.child.src,/signed-2\/iframe/);
 video.onerror();
 assert.equal(box.child.tag,'iframe');
 await button.onclick();
 assert.equal(box.child.tag,'video');
});
test('timeout and library failure fall back to signed embed',async()=>{
 for(const native of [true,false]){
  const {box,timeout}=create(native);
  await tick();
  if(native)timeout();
  await tick();
  assert.match(box.child.src,/signed-2\/iframe/);
 }
});
