/* ---------- RENDER ---------- */
const D=[['onb','Onboarding'],['loc','Location'],['home','Home'],['alerts','Notifications'],['live','Live alert'],['guide','Heat guide']];
const VIEWS={onb,loc,home,alerts,live,guide,prof,fam};
function draw(){
 const s=document.getElementById('scr');
 s.innerHTML=VIEWS[S.screen]();
 s.style.paddingBottom=S.screen=='live'?0:'';
 if(S.screen!==lastScr)s.scrollTop=0;
 lastScr=S.screen;
 const tb=document.getElementById('tabs'),show=!['onb','loc','live'].includes(S.screen);
 tb.style.display=show?'flex':'none';tb.innerHTML=show?tabs(S.screen):'';
 document.getElementById('dev').innerHTML=D.map(d=>`<button class="${S.screen==d[0]?'on':''}" onclick="nav('${d[0]}')">${d[1]}</button>`).join('');
 // countdown only runs on the live-alert screen and stops once marked safe
 clearInterval(tick);tick=null;
 if(S.screen=='live'&&!S.safe){
  tick=setInterval(()=>{
   const e=document.getElementById('tm');
   if(!e||S.screen!=='live'){clearInterval(tick);tick=null;return}
   e.textContent=fmtTime(remaining());
  },1000);
 }
}
window.addEventListener('online',()=>{S.online=true});
window.addEventListener('offline',()=>{S.online=false});
document.documentElement.lang=S.lang;
try{const P=JSON.parse(localStorage.getItem('rs_profile')||'null');if(P){S.lang=P.lang||S.lang;S.role=P.role==null?null:P.role;S.loc=P.loc||null;S.family=Array.isArray(P.family)?P.family:[];if(S.role!=null&&S.loc)S.screen='home'}}catch(e){}
try{S.safe=localStorage.getItem('rs_safe')==='1';S.wx=JSON.parse(localStorage.getItem('rs_wx'))}catch(e){}
draw();if(S.screen==='home')loadWeather();
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
