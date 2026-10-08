const http=require('http'),fs=require('fs'),path=require('path'),https=require('https');
const env=require('./scripts/load-env')(),PORT=env.PORT||3000,ROOT=path.join(__dirname,'public');
const WX=env.WEATHER_API_URL||'https://api.open-meteo.com/v1/forecast',NOM=env.NOMINATIM_URL||'https://nominatim.openstreetmap.org/reverse';
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png'};
const cache=new Map(),hits=new Map();
const send=(res,c,o)=>{res.writeHead(c,{'Content-Type':'application/json'});res.end(JSON.stringify(o))};
const limited=ip=>{const n=Date.now(),a=(hits.get(ip)||[]).filter(t=>n-t<60000);a.push(n);hits.set(ip,a);return a.length>60};
async function getJson(url,headers){const r=await fetch(url,{headers,signal:AbortSignal.timeout(10000)});if(!r.ok)throw new Error('upstream '+r.status);return r.json()}
async function weather(lat,lon){
 const k=lat.toFixed(2)+','+lon.toFixed(2),c=cache.get(k);if(c&&Date.now()-c.t<6e5)return c.v;
 const q='?latitude='+lat+'&longitude='+lon+'&timezone=auto&forecast_days=5&wind_speed_unit=kmh&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_gusts_10m,cloud_cover&daily=temperature_2m_max,precipitation_sum,precipitation_probability_max,weather_code,wind_gusts_10m_max,cloud_cover_mean'+(env.WEATHER_API_KEY?'&apikey='+encodeURIComponent(env.WEATHER_API_KEY):'');
 const j=await getJson(WX+q),cu=j.current,d=j.daily;if(!cu||!d)throw new Error('bad payload');
 const v={source:'open-meteo',asOf:cu.time,tempC:Math.round(cu.temperature_2m),feelsC:Math.round(cu.apparent_temperature),humidity:Math.round(cu.relative_humidity_2m),windKmh:Math.round(cu.wind_speed_10m),gustKmh:Math.max(cu.wind_gusts_10m||0,d.wind_gusts_10m_max[0]||0),precipMm:Math.max(cu.precipitation||0,d.precipitation_sum[0]||0),rainPct:d.precipitation_probability_max[0]||0,code:Math.max(cu.weather_code,d.weather_code[0]),localHour:+String(cu.time).slice(11,13),daily:d.temperature_2m_max.map(Math.round),cloudy:d.cloud_cover_mean.map(x=>x>=60)};
 cache.set(k,{t:Date.now(),v});return v;
}
const BDC=env.BIGDATACLOUD_URL||'https://api.bigdatacloud.net/data/reverse-geocode-client';
const norm=a=>({village:a.village||a.hamlet||a.town||a.suburb||a.neighbourhood||a.city||'',taluka:a.county||a.city_district||a.subdistrict||'',district:a.state_district||a.district||'',state:a.state||''});
async function geocode(lat,lon,lang){
 const UA={'User-Agent':env.NOMINATIM_USER_AGENT||'RutuSajag/1.0 (set NOMINATIM_USER_AGENT)'};
 for(const z of[14,10]){try{const j=await getJson(NOM+'?format=jsonv2&zoom='+z+'&addressdetails=1&lat='+lat+'&lon='+lon+'&accept-language='+lang+',en',UA),r=norm(j.address||{});if(r.village||r.taluka||r.district)return Object.assign(r,{source:'nominatim'})}catch(e){}}
 try{const j=await getJson(BDC+'?latitude='+lat+'&longitude='+lon+'&localityLanguage='+lang),ad=(j.localityInfo&&j.localityInfo.administrative)||[],lv=n=>(ad.find(x=>x.adminLevel===n)||{}).name||'';
  const r={village:j.locality||j.city||'',taluka:lv(6),district:lv(5),state:j.principalSubdivision||''};if(r.village||r.taluka||r.district)return Object.assign(r,{source:'bigdatacloud'})}catch(e){}
 return{village:'',taluka:'',district:'',state:'',source:'none'};
}
const LANG={mr:'Marathi',hi:'Hindi',en:'English'};
async function explain(b){
 if(!env.ANTHROPIC_API_KEY)return null;
 if(!LANG[b.lang]||!Array.isArray(b.actions)||b.actions.length>6)throw new Error('bad input');
 const sys='You rewrite VERIFIED safety actions for rural users. Rules: never change or question the hazard or risk level; never add thresholds, numbers or actions that are not provided; never diagnose, name medicines, or claim certainty. Reply in '+LANG[b.lang]+', max 3 short plain sentences: explain the risk simply, then tell this user role what to do using only the provided actions.';
 const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:{'x-api-key':env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01','content-type':'application/json'},signal:AbortSignal.timeout(12000),
  body:JSON.stringify({model:env.ANTHROPIC_MODEL||'claude-haiku-4-5-20251001',max_tokens:300,system:sys,messages:[{role:'user',content:JSON.stringify({hazard:b.hazard,risk_level:b.level,user_role:String(b.role).slice(0,40),area:String(b.district||'').slice(0,60),weather:b.weather,verified_actions:b.actions.map(a=>String(a).slice(0,160))})}]})});
 if(!r.ok)throw new Error('ai '+r.status);const t=((await r.json()).content||[]).map(x=>x.text||'').join('').trim();
 if(!t||t.length>700)throw new Error('ai output rejected');return t;
}
const body=req=>new Promise((ok,no)=>{let d='';req.on('data',c=>{d+=c;if(d.length>8192){no(new Error('big'));req.destroy()}});req.on('end',()=>{try{ok(JSON.parse(d||'{}'))}catch(e){no(e)}})});
http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://x'),p=decodeURIComponent(u.pathname);
 if(p.startsWith('/api/')){
  if(limited(req.socket.remoteAddress))return send(res,429,{error:'rate'});
  try{
   if(p==='/api/weather'){const lat=+u.searchParams.get('lat'),lon=+u.searchParams.get('lon');
    if(!(Math.abs(lat)<=90&&Math.abs(lon)<=180)||!u.searchParams.get('lat'))return send(res,400,{error:'bad coords'});return send(res,200,await weather(lat,lon))}
   if(p==='/api/geocode'){const lat=+u.searchParams.get('lat'),lon=+u.searchParams.get('lon');if(!u.searchParams.get('lat')||!(Math.abs(lat)<=90&&Math.abs(lon)<=180))return send(res,400,{error:'bad coords'});
    return send(res,200,await geocode(lat,lon,(u.searchParams.get('accept-language')||'en').replace(/[^a-z-]/gi,'').slice(0,5)||'en'))}
   if(p==='/api/explain'&&req.method==='POST'){let t=null;try{t=await explain(await body(req))}catch(e){}return send(res,200,t?{ok:true,text:t}:{ok:false})}
   return send(res,404,{error:'not found'});
  }catch(e){return send(res,502,{error:'upstream unavailable'})}
 }
 const f=path.join(ROOT,path.normalize(p.endsWith('/')?p+'index.html':p));
 if(!f.startsWith(ROOT)){res.writeHead(403);return res.end('Forbidden')}
 fs.readFile(f,(e,d)=>{if(e){res.writeHead(404);return res.end('Not found')}res.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream','Cache-Control':'no-cache'});res.end(d)});
}).listen(PORT,()=>console.log('Rutu Sajag running at http://localhost:'+PORT));
