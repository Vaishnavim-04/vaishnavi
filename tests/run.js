// node tests/run.js : engine rules, backend proxy (mock upstreams), UI render (DOM stub). Not a real browser.
const http=require('http'),vm=require('vm'),fs=require('fs'),path=require('path'),cp=require('child_process'),assert=require('assert');
const J=n=>fs.readFileSync(path.join(__dirname,'../public/js/'+n+'.js'),'utf8');
const mk=(o)=>{const cu=Object.assign({time:'2026-07-10T14:00',temperature_2m:30,apparent_temperature:31,relative_humidity_2m:50,precipitation:0,weather_code:1,wind_speed_10m:10,wind_gusts_10m:15,cloud_cover:20},o);
 return{current:cu,daily:{temperature_2m_max:[cu.temperature_2m,30,30,30,30],precipitation_sum:[o&&o.rain||0,0,0,0,0],precipitation_probability_max:[10,0,0,0,0],weather_code:[cu.weather_code,1,1,1,1],wind_gusts_10m_max:[cu.wind_gusts_10m,0,0,0,0],cloud_cover_mean:[20,70,0,0,0]}}};
let cur=mk({});
const up=http.createServer((q,r)=>{r.setHeader('content-type','application/json');const u=new URL(q.url,'http://x'),la=u.searchParams.get('lat')||u.searchParams.get('latitude');
 if(u.pathname==='/nom')return r.end(JSON.stringify(la==='20.1'?{address:{village:'Khed',county:'Darwha',state_district:'Yavatmal',state:'Maharashtra'}}:la==='20.2'?{address:{county:'Darwha',state_district:'Yavatmal',state:'Maharashtra'}}:{address:{}}));
 if(u.pathname==='/bdc')return r.end(JSON.stringify(la==='20.3'?{locality:'Pusad',principalSubdivision:'Maharashtra',localityInfo:{administrative:[{adminLevel:5,name:'Yavatmal'},{adminLevel:6,name:'Pusad'}]}}:{}));
 r.end(JSON.stringify(cur))}).listen(4101);
const ENV=Object.assign({},process.env,{PORT:'4100',WEATHER_API_URL:'http://localhost:4101/wx',NOMINATIM_URL:'http://localhost:4101/nom',BIGDATACLOUD_URL:'http://localhost:4101/bdc'});
const srv=cp.spawn('node',['server.js'],{cwd:path.join(__dirname,'..'),env:ENV});
const get=async u=>{const r=await fetch('http://localhost:4100'+u);return[r.status,await r.json().catch(()=>null)]};
function page(store={},inputs={}){ // classic-script globals like a browser
 const el={innerHTML:'',style:{},scrollTop:0},ctx={addEventListener(){},document:{getElementById:id=>inputs[id]||el,documentElement:{}},navigator:{onLine:true,geolocation:{getCurrentPosition:(ok)=>ok({coords:{latitude:+(inputs.lat||20.1),longitude:77.7,accuracy:10}})}},speechSynthesis:undefined,localStorage:{getItem:k=>store[k]===undefined?null:store[k],setItem(k,v){store[k]=String(v)}},navigator2:0,console,setTimeout,clearTimeout,AbortController,setInterval(){},clearInterval(){},fetch:(u,o)=>fetch('http://localhost:4100'+u,o),Promise,JSON,Math,Date,Number,Array,Object,String,parseInt,isFinite:Number.isFinite};
 ctx.window=ctx;vm.createContext(ctx);
 vm.runInContext(['config','i18n','data','safety-config','safety-engine','guidance','state','services','icons','views','app'].map(J).join('\n')+';this.S=S;this.view=view;this.home=home;this.guide=guide;this.safetyEngine=safetyEngine;this.nav=nav;this.say=say;this.setRole=setRole;this.markSafe=markSafe;this.alerts=alerts;this.prof=prof;this.fam=fam;this.addFam=addFam;this.delFam=delFam;this.setLang=setLang;this.useMyLocation=useMyLocation;this.confirmLocation=confirmLocation;this.pickPlace=pickPlace;this.famLabel=famLabel;this.loadWeather=loadWeather;this.el=document.getElementById();this.t=t;this.GUIDE=GUIDE;this.LN=LN',ctx);return ctx}
(async()=>{try{
 await new Promise(r=>setTimeout(r,600));let c=page(),W=o=>Object.assign({tempC:30,feelsC:30,humidity:40,gustKmh:10,precipMm:0,code:1,localHour:14,asOf:'2026-07-10T14:00'},o),E=(w,role=1)=>c.safetyEngine({weather:W(w),role});
 assert.equal(E({}).hazard,'none','30C must not warn'); assert.equal(E({tempC:36,feelsC:36}).hazard,'none','36C below heat rule');
 assert.equal(E({tempC:46,feelsC:46}).hazard,'heat'); assert.equal(E({tempC:46,feelsC:46}).level,'extreme');
 assert.equal(E({code:96}).hazard,'lightning'); assert.equal(E({precipMm:120}).hazard,'rain'); assert.equal(E({gustKmh:70}).hazard,'wind');
 assert.ok(E({precipMm:70}).health.includes('water')&&E({precipMm:70}).health.includes('snake')&&E({precipMm:70}).health.includes('mosquito'));
 console.log('engine OK');
 let[s1,w1]=await get('/api/weather?lat=20.3&lon=77.7');assert.equal(s1,200);assert.equal(w1.tempC,30);
 cur=mk({temperature_2m:46,apparent_temperature:48});await get('/api/weather?lat=19.1&lon=77.1');
 let[,w2]=await get('/api/weather?lat=19.1&lon=77.1');assert.equal(w2.tempC,46);
 assert.equal((await get('/api/weather?lat=abc&lon=1'))[0],400);assert.equal((await get('/api/weather?lat=999&lon=1'))[0],400);
 const ex=await fetch('http://localhost:4100/api/explain',{method:'POST',body:'{"lang":"en","actions":["x"]}'});assert.equal((await ex.json()).ok,false,'no key -> fallback');
 const[sg,gj]=await get('/api/geocode?lat=20.3&lon=77.7&accept-language=mr');assert.equal(sg,200);
 console.log('backend OK (weather cache, validation, geocode proxy, AI fallback)');
 for(const[w,expect,not]of[[W({}),'No major hazard','heat'],[W({tempC:46,feelsC:46}),'','No major'],[W({code:95}),'Lightning','']]){
  c=page();c.S.lang='en';c.S.wx=Object.assign({source:'t',daily:[1,2,3,4,5],cloudy:[0,0,0,0,0],humidity:40,windKmh:5,rainPct:0},w);c.S.role=3;
  const h=c.home();assert.ok(!expect||h.includes(expect),'home shows '+expect);if(not==='heat')assert.ok(!h.includes(c.t().tag)&&!h.includes(c.GUIDE.en[3].adv),'no heat warning when cool');
  c.S.screen='guide';assert.ok(c.guide().includes('step'),'guide renders');}
 console.log('UI render OK (cool=no heat warning, heat, lightning, livestock role)');
 // geocode: shapes + fallbacks
 const G=async la=>(await get('/api/geocode?lat='+la+'&lon=77.7&accept-language=mr'))[1];
 let g=await G('20.1');assert.equal(g.village,'Khed');assert.equal(g.taluka,'Darwha');assert.equal(g.district,'Yavatmal');
 g=await G('20.2');assert.equal(g.taluka,'Darwha');assert.equal(g.source,'nominatim');
 g=await G('20.3');assert.equal(g.village,'Pusad');assert.equal(g.district,'Yavatmal');assert.equal(g.source,'bigdatacloud');
 g=await G('20.4');assert.equal(g.source,'none');assert.equal(g.village,'');
 console.log('geocode OK (village/taluka-only/fallback/none)');
 // profile flow
 const L=Object.assign;
 let store={},inp={},p=page(store,inp);p.S.lang='en';p.S.screen='prof';let h=p.prof();
 for(const bad of['Yavatmal','Mother','आई','Field','Farmer'])assert.ok(!h.includes(bad),'fresh profile has no fake '+bad);
 assert.ok(h.includes('Not selected')&&h.includes('Not added')&&h.includes('Location not set'));
 inp.lat=20.1;await p.useMyLocation();await new Promise(r=>setTimeout(r,400));assert.equal(p.S.ui.status,'detected');p.confirmLocation();p.S.screen='prof';assert.ok(p.prof().includes('Khed'),'GPS->village in profile');
 inp.lat=20.4;p=page({},inp);p.S.lang='en';await p.useMyLocation();await new Promise(r=>setTimeout(r,400));assert.equal(p.S.ui.status,'detected');p.confirmLocation();p.S.screen='prof';assert.ok(/°,/.test(p.prof()),'no names -> honest coordinates');
 p=page(store,inp);p.S.lang='en';p.setRole(1);p.S.screen='prof';assert.ok(p.prof().includes(p.t().r[1]));p.setLang('hi');assert.ok(p.prof().includes('हिन्दी')||p.prof().includes('हिंदी')||p.prof().includes(p.LN.hi));
 p.S.lang='en';inp.fnm={value:'Test Person'};inp.fph={value:'12'};p.addFam();assert.equal(p.S.family.length,0,'bad phone rejected');assert.ok(p.fam().includes('Enter a name'));
 inp.fph={value:'+91 98765 43210'};p.addFam();assert.equal(p.S.family.length,1);p.S.screen='prof';assert.ok(p.prof().includes('Test Person'));assert.ok(p.fam().includes('No SMS'),'no false notify claim');
 assert.ok(JSON.parse(store.rs_profile).family[0].name==='Test Person','persisted');p.delFam(0);assert.ok(p.prof().includes('Not added'));
 p=page(store,inp);p.S.lang='en';p.S.wx={source:'t',tempC:30,humidity:40,windKmh:5,rainPct:0,gustKmh:5,precipMm:0,code:1,localHour:14,asOf:'2026-07-10T14:00',daily:[1,2,3,4,5],cloudy:[0,0,0,0,0]};assert.ok(p.alerts().includes('No active alerts'),'no fake alerts');
 p.S.wx.tempC=46;p.S.wx.feelsC=46;assert.ok(p.alerts().includes(p.t().tag)&&p.alerts().includes('14:00'),'real alert from data');
 console.log('profile OK (GPS->village, role, language, family, persistence, no fake data)');
 console.log('ALL TESTS PASSED');
}catch(e){console.error('FAIL',e.message||e);process.exitCode=1}finally{srv.kill();up.close()}})();
