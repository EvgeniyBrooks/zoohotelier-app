'use strict';
const welcome=require('../lib/noya-welcome.cjs');

module.exports=async(req,res)=>{
 if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Method not allowed'});
 const config=welcome.config();
 if(!config)return res.status(200).json({required:false});
 try{
  const user=welcome.identity(req);
  const state=await welcome.status(user.id);
  if(!state||state.completed)return res.status(200).json({required:false});
  if(req.method==='POST'){
   if(req.body?.skip===true){
    // Only finish onboarding for the verified member. Keep actual viewing progress.
    const key=process.env.SUPABASE_SERVICE_ROLE_KEY;
    const result=await fetch(process.env.NEXT_PUBLIC_SUPABASE_URL+'/rest/v1/noya_club_welcome?on_conflict=student_id',{
     method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',
      Prefer:'resolution=merge-duplicates,return=minimal'},
     body:JSON.stringify({student_id:state.student_id,completed_at:new Date().toISOString()}),
     signal:AbortSignal.timeout(8000)
    });
    if(!result.ok)throw Error('Could not skip welcome');
    return res.status(200).json({required:false});
   }
   const {position,ended=false}=req.body;
   if(!Number.isInteger(position)||position<0||position>209||typeof ended!=='boolean')
    return res.status(400).json({error:'Invalid playback progress'});
   const saved=await welcome.rpc('noya_club_welcome_progress',{
    p_student:state.student_id,p_position:position,p_ended:ended
   });
   return res.status(200).json({required:!saved.completed,position:saved.position_seconds});
  }
  const account=process.env.CLOUDFLARE_ACCOUNT_ID,token=process.env.CLOUDFLARE_API_TOKEN;
  if(!account||!token)throw new Error('NOYA welcome playback unavailable');
  const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+account+'/stream/'+config.video+'/token',{
   method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   body:JSON.stringify({exp:Math.floor(Date.now()/1000)+3600,downloadable:false}),
   signal:AbortSignal.timeout(8000)
  });
  const data=await response.json();
  if(!response.ok||!data.success||!data.result?.token)throw new Error('NOYA welcome playback unavailable');
  return res.status(200).json({
   required:true,position:state.position_seconds,
   playerUrl:'https://customer-9y0wom20nneqpu4g.cloudflarestream.com/'+encodeURIComponent(data.result.token)+'/iframe'
  });
 }catch(error){
  return res.status(error.status===401?401:503).json({error:'Не удалось открыть приветствие. Попробуй ещё раз.'});
 }
};
