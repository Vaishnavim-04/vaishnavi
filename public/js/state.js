/* ---------- APP STATE ---------- */
const ACTIVITIES=['field_work','irrigation','machinery','travelling','animal_care','at_home'];
const S={
 lang:CFG.DEFAULT_LANG,role:null,family:[],famErr:false,famDraft:{n:'',p:''},screen:'onb',
 activity:null,            // reserved for the safety engine; no UI yet
 loc:null,                 // {placeId?|village,taluka,district,state,lat,lon,source:'gps'|'manual'}
 locReturn:'home',
 ui:{status:'idle',msg:null,pending:null,reqId:0}, // location step: idle|detecting|detected|error
 safe:false,alertEnd:null,wx:null,expl:null,
 online:(typeof navigator!=='undefined'&&navigator.onLine!==false)
};
let tick=null,lastScr=null;
const t=()=>T[S.lang],N=s=>S.lang==='en'?String(s):String(s).replace(/\d/g,d=>'०१२३४५६७८९'[d]);

const roleName=()=>S.role==null?'':t().r[S.role];
const esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
function saveProfile(){try{localStorage.setItem('rs_profile',JSON.stringify({lang:S.lang,role:S.role,loc:S.loc,family:S.family}))}catch(e){}}
