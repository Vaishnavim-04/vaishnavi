/* ---------- LOCATION SERVICE ---------- */
// GPS gives ONLY latitude/longitude. Village names come from reverseGeocode().
function locationService(){
 return new Promise((resolve,reject)=>{
  if(!('geolocation' in navigator)){reject({code:'unsupported'});return}
  try{
   navigator.geolocation.getCurrentPosition(
    p=>resolve({lat:p.coords.latitude,lon:p.coords.longitude,accuracy:p.coords.accuracy}),
    e=>reject({code:e&&e.code===1?'denied':e&&e.code===3?'timeout':'unavailable'}),
    {enableHighAccuracy:true,timeout:15000,maximumAge:60000});
  }catch(e){reject({code:'unavailable'})}
 });
}
// Prototype implementation: OpenStreetMap Nominatim (no API key; light demo use only).
// Replace this ONE function with your production geocoder later.
// Returns {village,taluka,district,state} or throws.
async function reverseGeocode(lat,lon,lang){
 // Backend /api/geocode tries Nominatim (2 zoom levels) then a fallback provider. Names may be empty: we then show coordinates, never fake names.
 if(!S.online)throw{code:'offline'};
 const ctl=new AbortController(),to=setTimeout(()=>ctl.abort(),20000);
 try{
  const r=await fetch(CFG.GEOCODER_URL+'?lat='+encodeURIComponent(lat)+'&lon='+encodeURIComponent(lon)+'&accept-language='+encodeURIComponent(lang),{signal:ctl.signal});
  if(!r.ok)throw{code:'http'};
  const j=await r.json(),a=j.address||j;
  return{village:a.village||a.hamlet||a.town||a.suburb||a.neighbourhood||a.locality||a.city||'',taluka:a.taluka||a.county||a.city_district||a.subdistrict||'',district:a.district||a.state_district||'',state:a.state||''};
 }finally{clearTimeout(to)}
}
function setUi(o){Object.assign(S.ui,o);if(S.screen==='loc')draw()}
async function useMyLocation(){
 if(S.ui.status==='detecting')return;
 const id=++S.ui.reqId,live=()=>S.ui.reqId===id;
 setUi({status:'detecting',msg:null,pending:null});
 // watchdog: some browsers never answer if the permission prompt is ignored
 const wd=setTimeout(()=>{if(live()){S.ui.reqId++;setUi({status:'error',msg:'e_timeout'})}},20000);
 try{
  const pos=await locationService();if(!live())return;
  let place;
  try{place=await reverseGeocode(pos.lat,pos.lon,S.lang)}
  catch(e){if(live())setUi({status:'error',msg:'e_name'});return}
  if(!live())return;
  setUi({status:'detected',pending:{...place,lat:pos.lat,lon:pos.lon,source:'gps'}});
 }catch(e){
  if(live())setUi({status:'error',msg:({denied:'e_denied',unsupported:'e_unsup',timeout:'e_timeout'})[e&&e.code]||'e_unavail'});
 }finally{clearTimeout(wd)}
}
function finishLocation(){const to=S.locReturn||'home';S.locReturn='home';nav(to);loadWeather()}
function confirmLocation(){if(!S.ui.pending)return;S.loc=S.ui.pending;saveProfile();finishLocation()}
function pickPlace(id){const p=GAZ.places.find(x=>x.id===id);if(!p)return;S.loc={placeId:id,lat:p.lat,lon:p.lon,source:'manual'};saveProfile();finishLocation()}
function changeLocation(){S.locReturn='prof';nav('loc')}
// helpers to read the stored location
function locParts(L){
 if(!L)return null;
 if(L.placeId){const p=GAZ.places.find(x=>x.id===L.placeId);return{name:p.name[S.lang],district:GAZ.district[S.lang],sub:GAZ.state[S.lang]}}
 const name=L.village||L.taluka||L.district||(Number(L.lat).toFixed(3)+'°, '+Number(L.lon).toFixed(3)+'°');
 return{name,district:L.district||(L.taluka&&L.village?L.taluka:''),sub:[L.taluka&&L.village?L.taluka:'',L.district].filter(Boolean).join(' · ')}
}
function locLabel(){const p=locParts(S.loc);return p?[p.name,p.district].filter(Boolean).join(', '):t().nl}
function locDistrict(){const p=locParts(S.loc);return p?p.district:''}
function locCoords(){return S.loc&&S.loc.lat!=null?{lat:S.loc.lat,lon:S.loc.lon}:{lat:null,lon:null}}

/* ---------- WEATHER SERVICE: calls OUR backend (/api/weather); keys stay server-side. Last good result cached for offline. ---------- */
const NOWX={source:'none',tempC:'–',humidity:'–',windKmh:'–',rainPct:'–',gustKmh:0,precipMm:0,code:0,localHour:12,daily:['–','–','–','–','–'],cloudy:[0,0,0,0,0]};
function getWeatherData(){return S.wx||NOWX}
async function loadWeather(){
 const c=locCoords();if(c.lat==null)return;
 try{const r=await fetch('/api/weather?lat='+c.lat+'&lon='+c.lon);if(!r.ok)throw 0;S.wx=await r.json();try{localStorage.setItem('rs_wx',JSON.stringify(S.wx))}catch(e){}}
 catch(e){try{S.wx=JSON.parse(localStorage.getItem('rs_wx'))||null}catch(_){S.wx=null}}
 S.expl=null;draw();loadExplain();
}
/* ---------- ALERT SAMPLE (lightning) ---------- */
const ALERT={type:'lightning',minutes:45,source:'sample'};

function view(){
 const w=getWeatherData(),risk=safetyEngine({weather:w,role:S.role,activity:S.activity});
 return{w,risk,g:guidanceService(risk,S.role==null?2:S.role,S.lang)};
}

/* ---------- AI EXPLAIN: backend rewords VERIFIED actions only; falls back silently to static text ---------- */
let expKey='';
async function loadExplain(){
 if(S.screen!=='guide')return;
 const{w,risk,g}=view(),k=[risk.hazard,risk.levelIndex,S.role,S.lang].join();
 if(k===expKey)return;expKey=k;S.expl=null;if(risk.hazard==='none'||!S.online)return;
 try{const r=await fetch('/api/explain',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hazard:risk.hazard,level:risk.level,role:roleName()||'general',lang:S.lang,district:locDistrict(),weather:{tempC:w.tempC,gustKmh:w.gustKmh,precipMm:w.precipMm},actions:g.g.map(x=>x[1])})});
  const j=await r.json();if(j.ok&&expKey===k){S.expl=j.text;if(S.screen==='guide')draw()}}catch(e){}
}
/* ---------- VOICE SERVICE ---------- */
function say(){
 try{
  if(!('speechSynthesis' in window)||typeof SpeechSynthesisUtterance==='undefined')return;
  const{w,risk,g}=view(),u=new SpeechSynthesisUtterance([hazHead(risk),hazBig(risk,w),g.adv].concat(g.g.map(x=>x[1])).join('. '));
  u.lang=VOICE[S.lang];speechSynthesis.cancel();speechSynthesis.speak(u);
 }catch(e){}
}
function stopVoice(){try{if('speechSynthesis' in window)speechSynthesis.cancel()}catch(e){}}

/* ---------- ACTIONS ---------- */
function openHealthCentres(){
 const c=locCoords(),q='primary health centre near '+(c.lat!=null?c.lat+','+c.lon:locLabel());
 try{window.open(CFG.MAPS_SEARCH_URL+encodeURIComponent(q),'_blank','noopener')}catch(e){}
}
function markSafe(){if(S.safe)return;S.safe=true;try{localStorage.setItem('rs_safe','1')}catch(e){}draw()} // state is saved; NO SMS is sent (simulated)
function remaining(){return Math.max(0,Math.floor((S.alertEnd-Date.now())/1000))}
const fmtTime=s=>N(String(s/60|0).padStart(2,'0')+':'+String(s%60).padStart(2,'0'));
function nav(s){
 if(s==='live'&&!S.alertEnd)S.alertEnd=Date.now()+ALERT.minutes*60000;
 if(s==='loc'){S.ui.reqId++;S.ui={status:'idle',msg:null,pending:null,reqId:S.ui.reqId}}
 if(s!==S.screen)stopVoice();
 S.screen=s;draw();if(s==='guide')loadExplain();
}
function setLang(l){S.lang=l;saveProfile();document.documentElement.lang=l;draw();loadExplain()}
function setRole(i){S.role=i;saveProfile();draw();loadExplain()}


/* ---------- FAMILY / EMERGENCY CONTACTS (stored on this device only; nothing is sent anywhere) ---------- */
function famVal(id){const e=document.getElementById(id);return e?String(e.value||'').trim():''}
function addFam(){
 const n=famVal('fnm').slice(0,40),p=famVal('fph').replace(/[\s-]/g,'');
 if(!n||!/^\+?\d{10,13}$/.test(p)||S.family.length>=5){S.famErr=true;S.famDraft={n,p:famVal('fph')};draw();return}
 S.family.push({name:n,phone:p});S.famErr=false;S.famDraft={n:'',p:''};saveProfile();draw();
}
function delFam(i){S.family.splice(i,1);saveProfile();draw()}
const famLabel=()=>S.family.length?S.family.map(f=>f.name).join(', '):t().fe;
