'use strict';

// NOYA CLUB: Node.js HTTP adapter for Amvera.
// This preserves the existing Vercel-style (req, res) API handlers and paths.
// No Supabase data, Cloudflare videos, or payment secrets are stored here.
const http = require('node:http');
const fs = require('node:fs');
const zlib = require('node:zlib');
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const browser=require('./lib/noya-browser.cjs');
const ROOT = __dirname;
const entryPage=require('./lib/noya-entry-page.cjs');
let metricMinute=0,metricCount=0;
async function entryMetric(req,res){
  // Browser-supplied aggregate counters, never used for authentication.
  const minute=Math.floor(Date.now()/60000);
  if(metricMinute!==minute){metricMinute=minute;metricCount=0;}
  if(req.method!=='POST'||req.headers['sec-fetch-site']==='cross-site'||++metricCount>240){
    res.writeHead(204);return res.end();
  }
  const value=await readBody(req,100);
  if(/^(menu|club) (start|slow|retry|ready|failed|guest|denied|section|script|welcome) (ios|android|web|other) [0-9]{1,5}$/.test(value)){
    console.log('NOYA entry',value);
  }
  res.writeHead(204,{'Cache-Control':'no-store'});res.end();
}
// A stable, non-secret build fingerprint lets a health probe see the switch.
const SERVER_BUILD = require('node:crypto').createHash('sha256')
  .update(fs.readFileSync(__filename)).digest('hex').slice(0,12);
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_WEBHOOK_BYTES = 120000;
const JOIN_MEDIA = require('./lib/noya-join-media.json');
const PUBLIC_PAGES = new Set([
  'login.html','join.html',
  'index.html','club.html','club-demo.html','club-admin.html',
  'course-live.html','shop.html','club-terms.html','about.html',
  'community-rules.html','faq.html','policies.html','privacy.html',
  'journey.html','coach.html','club-menu.html'
]);

const REWRITES = Object.freeze({
  '/api/club-checkout': ['club-diagnostic', 'noyaBilling', '1'],
  '/api/club-prodamus-webhook': ['club-diagnostic', 'noyaWebhook', '1'],
  '/api/club-reward-pdf': ['club-diagnostic', 'noyaPdf', '1'],
  '/api/admin-cohort-create': ['admin-cohorts', 'noyaLegacyAdmin', 'cohort-create'],
  '/api/admin-cohort-delete': ['admin-cohorts', 'noyaLegacyAdmin', 'cohort-delete'],
  '/api/admin-cohort': ['admin-cohorts', 'noyaLegacyAdmin', 'cohort'],
  '/api/admin-student-update': ['admin-cohorts', 'noyaLegacyAdmin', 'student-update'],
  '/api/admin-students': ['admin-cohorts', 'noyaLegacyAdmin', 'students']
});

const ENDPOINTS = new Set([
  'admin-cohorts','club-diagnostic','club-lessons','club-members',
  'club-progress','club-shop','club-trial','club-video-token',
  'care-playback','member-materials','stream-token','telegram-auth','club-journey','telegram-bot','club-welcome'
]);

const MIME = Object.freeze({
  '.html':'text/html; charset=utf-8',
  '.js':'text/javascript; charset=utf-8',
  '.mjs':'text/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8',
  '.svg':'image/svg+xml',
  '.png':'image/png',
  '.jpg':'image/jpeg',
  '.jpeg':'image/jpeg',
  '.webp':'image/webp',
  '.gif':'image/gif',
  '.ico':'image/x-icon',
  '.woff':'font/woff',
  '.woff2':'font/woff2',
  '.ttf':'font/ttf',
  '.mp4':'video/mp4'
});

const loaded = new Map();
const WELCOME_PROTECTED = new Set(['club-lessons','club-video-token','club-progress','club-members','club-journey','club-shop']);
const welcome=require('./lib/noya-welcome.cjs');
async function handlerFor(name) {
  if(!ENDPOINTS.has(name))return null;
  if(!loaded.has(name)){
    const filename=path.join(ROOT,'api',name+'.js');
    loaded.set(name,import(pathToFileURL(filename).href).then(m=>{
      const handler=m.default || m;
      if(typeof handler!=='function')throw new Error('Invalid API export: '+name);
      return handler;
    }).catch(err=>{loaded.delete(name);throw err;}));
  }
  return loaded.get(name);
}

function json(res,code,data) {
  if(res.writableEnded)return;
  res.statusCode=code;
  res.setHeader('Content-Type','application/json; charset=utf-8');
  res.setHeader('Cache-Control','no-store');
  res.end(JSON.stringify(data));
}

function addResponseMethods(res) {
  res.status=function(code){res.statusCode=code;return res;};
  res.json=function(body){json(res,res.statusCode||200,body);return res;};
  res.send=function(body){
    if(res.writableEnded)return res;
    if(body===undefined||body===null){res.end();return res;}
    if(typeof body==='object'&&!Buffer.isBuffer(body))return res.json(body);
    if(!res.hasHeader('Content-Type'))res.setHeader('Content-Type',
      Buffer.isBuffer(body)?'application/octet-stream':'text/plain; charset=utf-8');
    res.end(body);
    return res;
  };
  res.redirect=function(url){
    res.statusCode=302;res.setHeader('Location',String(url));res.end();return res;
  };
}

async function readBody(req,maxBytes=MAX_JSON_BYTES) {
  const chunks=[];let count=0;
  for await (const chunk of req) {
    count+=chunk.length;
    if(count>maxBytes) {
      const err=new Error('Request body too large');err.status=413;throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function prepareBody(req) {
  const type=String(req.headers['content-type']||'').toLowerCase();
  // Prodamus multipart signature verification requires the original stream;
  // lib/club-prodamus-webhook.js already implements bounded raw parsing.
  if(type.startsWith('multipart/form-data')) {
    if(Number(req.headers['content-length']||0)>MAX_WEBHOOK_BYTES) {
      const err=new Error('Callback too large');err.status=413;throw err;
    }
    return;
  }
  const body=await readBody(req);
  if(!body.trim()){req.body={};return;}
  if(type.includes('application/json')||type.includes('+json')) {
    try{req.body=JSON.parse(body);}
    catch{const err=new Error('Invalid JSON');err.status=400;throw err;}
    return;
  }
  if(type.includes('application/x-www-form-urlencoded')) {
    const result=Object.create(null);
    for(const [key,value] of new URLSearchParams(body)) {
      if(Object.hasOwn(result,key)) {
        const err=new Error('Duplicate form field');err.status=400;throw err;
      }
      result[key]=value;
    }
    req.body=result;
    return;
  }
  req.body=body;
}

async function serveApi(req,res,pathname,url) {
  const alias=REWRITES[pathname];
  const endpoint=alias?alias[0]:/^\/api\/([a-z0-9-]+)$/.exec(pathname)?.[1];
  if(!endpoint||!ENDPOINTS.has(endpoint)){
    return json(res,404,{error:'API not found'});
  }
  if(alias)url.searchParams.set(alias[1],alias[2]);
  req.query=Object.fromEntries(url.searchParams);
  req.originalUrl=req.url;
  if(req.method==='GET' && (pathname==='/api/club-trial' ||
      (pathname==='/api/club-checkout' && req.query.status==='1') ||
      (pathname==='/api/club-diagnostic' && req.query.account==='1'))){
    const started=Date.now();
    // Fixed labels only. No Telegram data, URL, identifiers or response payload.
    res.once('close',()=>console.log('NOYA access',pathname,
      res.writableFinished?res.statusCode:'disconnected',Date.now()-started+'ms'));
  }
  res.setHeader('Cache-Control','private, no-store');
  if(!['GET','HEAD'].includes(req.method))await prepareBody(req);
  if(!await browser.attach(req,endpoint))return json(res,401,{error:'Browser session expired'});
  const isReferralClaim=endpoint==='club-shop'&&req.body?.action==='referral_claim';
  if(welcome.config()&&(WELCOME_PROTECTED.has(endpoint)||pathname==='/api/club-reward-pdf')&&!isReferralClaim){
    let who;
    try{who=welcome.identity(req);}catch(error){
      if(error.status!==401)throw error;
      return json(res,401,{error:'Открой NOYA CLUB через Telegram.'});
    }
    if(await welcome.pending(who.id))
      return json(res,403,{code:'WELCOME_REQUIRED',error:'Посмотри или пропусти приветственное видео.'});
  }
  require('./lib/noya-care-signals.cjs').observe(req,res,endpoint);
  const handler=await handlerFor(endpoint);
  await handler(req,res);
  if(!res.writableEnded)res.end();
}

function assetPath(pathname) {
  if(pathname==='/'||pathname==='')return path.join(ROOT,'index.html');
  let clean;
  try{clean=decodeURIComponent(pathname);}
  catch{return null;}
  // Only publish media named in the invitation manifest. Other persistent files stay private.
  if(clean.startsWith('/assets/join/')){
    const name=clean.slice('/assets/join/'.length);
    if(!Object.hasOwn(JOIN_MEDIA,name))return null;
    return path.join(process.env.NOYA_JOIN_MEDIA_DIR || '/data', JOIN_MEDIA[name]);
  }
  if(clean.startsWith('/assets/')) {
    if(clean.includes('\\')||clean.includes('\0'))return null;
    const filename=path.resolve(ROOT,'.'+clean);
    const prefix=path.join(ROOT,'assets')+path.sep;
    if(!filename.startsWith(prefix))return null;
    if(!Object.hasOwn(MIME,path.extname(filename).toLowerCase()))return null;
    return filename;
  }
  if(/^\/[a-z0-9-]+\.html$/i.test(clean)){
    const page=clean.slice(1);
    if(PUBLIC_PAGES.has(page))return path.join(ROOT,page);
  }
  return null;
}
async function serveStatic(req,res,pathname){
  if(req.method!=='GET'&&req.method!=='HEAD'){
    res.setHeader('Allow','GET, HEAD');return json(res,405,{error:'Method not allowed'});
  }
  if(pathname==='/club.html'||pathname==='/club-menu.html')return entryPage.serve(req,res,pathname.slice(1));
  const filename=assetPath(pathname);
  if(!filename)return json(res,404,{error:'Not found'});
  try{
    const stat=await fs.promises.stat(filename);
    if(!stat.isFile())return json(res,404,{error:'Not found'});
    res.statusCode=200;
    res.setHeader('Content-Type',MIME[path.extname(filename).toLowerCase()]||'text/html; charset=utf-8');
    const versioned=pathname.startsWith('/assets/')&&new URL(req.url,'http://localhost').searchParams.has('v');
    res.setHeader('Cache-Control',versioned?'public, max-age=86400':'no-cache, must-revalidate');
    // iOS WebViews probe the first bytes before starting inline video.
    let range;
    if(path.extname(filename).toLowerCase()==='.mp4'){
      res.setHeader('Accept-Ranges','bytes');
      const match=req.method==='GET'&&/^bytes=(\d*)-(\d*)$/i.exec(req.headers.range||'');
      if(match&&(match[1]||match[2])){
        const start=match[1]?Number(match[1]):Math.max(0,stat.size-Number(match[2]));
        // Some WebViews request bytes=0- even for preload="metadata". Send only the
        // first few seconds of each mobile review until playback asks for more.
        const preview=match[1]==='0'&&!match[2]&&filename.endsWith('-mobile.mp4');
        const end=preview?Math.min(stat.size,384*1024)-1:
          match[1]&&match[2]?Math.min(stat.size-1,Number(match[2])):stat.size-1;
        if(start>end){
          res.writeHead(416,{'Content-Range':'bytes */'+stat.size});
          return res.end();
        }
        range={start,end};
        res.statusCode=206;
        res.setHeader('Content-Range',`bytes ${start}-${end}/${stat.size}`);
      }
    }
    const acceptsGzip=(req.headers['accept-encoding']||'').split(',').some(value=>/^\s*gzip(?:\s*;|\s*$)/i.test(value)&&!/\bq\s*=\s*0(?:\.0*)?\s*$/i.test(value));
    const compress=req.method==='GET'&&stat.size>1024&&/\.(html|js|mjs|css|svg)$/.test(filename)&&acceptsGzip;
    res.setHeader('Vary','Accept-Encoding');
    if(compress)res.setHeader('Content-Encoding','gzip');else res.setHeader('Content-Length',range?range.end-range.start+1:stat.size);
    if(req.method==='HEAD'){res.end();return;}
    const stream=fs.createReadStream(filename,range).on('error',err=>{
      console.error('Static file stream error',err.code);
      if(!res.headersSent)json(res,500,{error:'Static file unavailable'});
      else res.destroy();
    });
    res.on('close',()=>stream.destroy());
    if(compress)stream.pipe(zlib.createGzip()).on('error',()=>res.destroy()).pipe(res);else stream.pipe(res);
  }catch(err){
    if(err.code==='ENOENT'||err.code==='ENOTDIR')return json(res,404,{error:'Not found'});
    throw err;
  }
}

const server=http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  addResponseMethods(res);
  try{
    const url=new URL(req.url||'/', 'http://localhost');
    const pathname=url.pathname;
    const material=pathname.match(/^\/api\/material-pdf\/([a-z-]+)$/);
    if(material){
      const {serveMaterial}=await import('./api/member-materials.js');
      return await serveMaterial(req,res,material[1],url.searchParams.get('token'));
    }
    if(pathname==='/api/entry-metric')return await entryMetric(req,res);
    if(pathname==='/api/browser-session'){
      if(req.method==='POST'){
        const body=await readBody(req,1024);
        try{req.body=JSON.parse(body);}catch{return json(res,400,{error:'Invalid request'});}
      }
      return await browser.session(req,res);
    }
    if(pathname==='/login'||pathname==='/login.html'){
      res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      res.setHeader('Referrer-Policy','no-referrer');
      return await serveStatic(req,res,'/login.html');
    }
    if(pathname==='/healthz'){
      res.setHeader('X-Noya-Build',SERVER_BUILD);
      return json(res,200,{ok:true,service:'noya-club'});
    }
    if(pathname.startsWith('/api/'))return await serveApi(req,res,pathname,url);
    const view=url.searchParams.get('view');
    const start=url.searchParams.get('tgWebAppStartParam')||'';
    const joinLaunch=(pathname==='/club.html'||pathname==='/club-menu.html')&&
      (view==='join'||(!view&&(start==='join'||/^paid_[A-Za-z0-9_-]{43}$/.test(start))));
    if(pathname==='/join/' && (req.method==='GET'||req.method==='HEAD')){
      res.writeHead(302,{Location:'/join'+url.search});
      return res.end();
    }
    if(pathname==='/join'||joinLaunch)return await serveStatic(req,res,'/join.html');
    return await serveStatic(req,res,pathname);
  }catch(error){
    console.error('NOYA HTTP request error:',error.status||500,error.message);
    if(!res.headersSent)json(res,error.status||500,{error:error.status?error.message:'Server error'});
    else res.destroy();
  }
});
server.requestTimeout=30000;
server.headersTimeout=35000;

if(require.main===module){
  if(!Number.isInteger(PORT)||PORT<1||PORT>65535)throw new Error('Invalid PORT');
  const shutdown = new AbortController();
  let botStopped = Promise.resolve();
  server.listen(PORT,HOST,()=>{
    console.log('NOYA CLUB listening on '+HOST+':'+PORT);
    if (process.env.NOYA_TELEGRAM_BOT_TOKEN) {
      const {supervise} = require('./lib/noya-bot-owner.cjs');
      const {createBot} = require('./lib/noya-bot.cjs');
      botStopped = supervise({signal:shutdown.signal, createBot});
    }
  });
  for(const signal of ['SIGTERM','SIGINT']) {
    process.once(signal,()=>{
      if (shutdown.signal.aborted) return;
      shutdown.abort();
      // Give the ingress time to stop routing requests here, then drain HTTP.
      setTimeout(()=>server.close(async()=>{
        await botStopped;
        process.exit(0);
      }),4000);
    });
  }
}

module.exports={server,REWRITES,ENDPOINTS,assetPath};

