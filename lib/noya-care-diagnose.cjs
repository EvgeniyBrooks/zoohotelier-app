'use strict';
const {get}=require('./noya-care-signals.cjs');
async function diagnose({id,account,fetcher,origin,text,state}){
 const isHome=/кабинет|(?:клуб|приложени).*(?:гру[зж]|откры)|(?:гру[зж]|откры|работа).*(?:клуб|приложени)/i.test(text);
 if(isHome)state.screen='home';
 else if(/урок|ролик|плеер|видео|щенк/i.test(text))state.screen='video';
 const home=state.screen==='home';
 const [member,page]=await Promise.allSettled([account(id),fetcher(origin+'/club.html',{method:'HEAD',signal:AbortSignal.timeout(5000)})]);
 const status=member.value?.status;
 const summary=status==='active'?'У вас активный доступ к клубу.':status==='trial'?'Пробный доступ ещё действует.':status==='expired'?'Срок вашей подписки закончился.':status==='none'?'На этом Telegram-аккаунте подписку не нашла.':'';
 const events=get(id);
 const last=events.filter(e=>e.kind===(home?'home':'video')).at(-1);
 const player=!home&&events.filter(e=>e.kind==='player'&&(!last||e.at>=last.at)).at(-1);
 let finding='';
 if(last?.status===423)finding='Клуб пока не открыл этот урок для вашего аккаунта. В карточке урока указано условие открытия: предыдущий урок или время выхода.';
 else if(last?.status===403)finding='Клуб получил ваш запрос и отклонил доступ. Если вы уже оплатили с этого аккаунта, повторно платить не нужно.';
 else if(last?.status===404)finding='Клуб не нашёл запрошенный материал. Напишите его название — проверим карточку.';
 else if(last?.status>=500)finding='В вашей попытке сервер вернул ошибку. Это видно по запросу из вашего аккаунта.';
 else if(player?.status==='player_error'||player?.status==='sdk_error')finding='На вашем устройстве плеер сообщил об ошибке. По этому сигналу нельзя различить сбой сети и сбой самого плеера.';
 else if(player?.status==='player_playing')finding='Плеер на вашем устройстве сообщил, что воспроизведение началось. В какой момент оно остановилось?';
 else if(last?.status===200)finding=home?'Последний запрос кабинета из вашего Telegram прошёл. Какой экран появляется дальше?':'Последний запрос видео'+(last.label?' («'+last.label+'»)':'')+' прошёл. Начало воспроизведения пока не подтверждено.';
 else if(last)finding='В последней попытке клуб вернул код '+last.status+'. Что было написано на экране?';
 else finding='За последние 20 минут я не вижу '+(home?'запроса кабинета':'запроса на воспроизведение')+' с вашего аккаунта. Откройте '+(home?'кабинет':'нужный урок')+' ещё раз и напишите, что появилось.';
 if(page.status!=='fulfilled'||!page.value.ok)finding+=' Страница клуба сейчас не ответила и при отдельной проверке.';
 if(!finding.endsWith('?')&&last&&!/Напишите|открытия/.test(finding))finding+=home?' Видите белый экран, загрузку или текст ошибки?':' Что видно при нажатии на видео — загрузка, чёрный экран или текст ошибки?';
 if(state.attempts>1&&!last)finding+=' Уточните, пожалуйста, у вас iPhone, Android или компьютер?';
 return [summary,finding].filter(Boolean).join('\n\n');
}
module.exports={diagnose};
