'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const zlib=require('node:zlib');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const pages=new Map();
// Only fixed public sources. Keep the SDK on the first response, including on
// Telegram Web where the native ready bridge isn't present.
function render(page){
 if(!['club.html','club-menu.html'].includes(page))throw Error('Unexpected entry page');
 const source=read(page).replace(/<link rel="preload" href="\.\/assets\/telegram-web-app\.js\?[^"]+" as="script">/g,'');
 return source.replace(/<script src="\.\/assets\/(telegram-web-app|noya-entry|noya-navigation|noya-video-actions|noya-welcome)\.js\?v=\d+"><\/script>/g,(_,name)=>{
  const body=read('assets/'+name+'.js');
  if(/<\/script/i.test(body))throw Error('Invalid inline source: '+name);
  return '<script>\n'+body+'\n</script>';
 }).replace(/<link rel="stylesheet" href="\.\/assets\/(club-account|noya-bonuses)\.css\?v=\d+">/g,(_,name)=>{
  const body=read('assets/'+name+'.css');
  if(/<\/style/i.test(body))throw Error('Invalid inline style');
  return '<style>'+body.replace(/url\((['"]?)\.\//g,'url($1./assets/')+'</style>';
 });
}
function serve(req,res,page){
 if(!pages.has(page)){
  const raw=Buffer.from(render(page));
  const tag='W/"'+crypto.createHash('sha256').update(raw).digest('hex').slice(0,24)+'"';
  pages.set(page,{raw,tag,gzip:zlib.gzipSync(raw,{level:6})});
 }
 const {raw,tag,gzip}=pages.get(page);
 res.setHeader('Content-Type','text/html; charset=utf-8');
 res.setHeader('Cache-Control','private, no-cache, must-revalidate');
 res.setHeader('ETag',tag);
 res.setHeader('Vary','Accept-Encoding');
 if(req.headers['if-none-match']===tag){res.statusCode=304;return res.end();}
 const compressed=(req.headers['accept-encoding']||'').split(',').some(v=>/^\s*gzip\b/i.test(v)&&!/\bq\s*=\s*0(?:\.0*)?\s*$/i.test(v));
 if(compressed)res.setHeader('Content-Encoding','gzip');
 const body=compressed?gzip:raw;
 res.setHeader('Content-Length',body.length);
 res.end(req.method==='HEAD'?undefined:body);
}
module.exports={render,serve};
