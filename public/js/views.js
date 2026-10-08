/* ---------- VIEWS ---------- */
function tabs(a){const d=t().tb,k=[['home','home'],['warn','alerts'],['book','guide'],['user','prof']];
 return k.map((x,i)=>`<button class="${a===x[1]?'on':''}" onclick="nav('${x[1]}')">${ic(x[0])}<span>${d[i]}</span></button>`).join('')}
function topbar(){return `<div class="top"><div><div class="loc">${ic('pin',14)} ${locLabel()}</div><h1>${(t().hi+roleName()).replace(/[,\s]+$/,'')}</h1></div><button class="bell" aria-label="${t().nt}" onclick="nav('alerts')">${ic('bell',24)}${activeHazards().length?`<i>${N(activeHazards().length)}</i>`:''}</button></div>`}
function hd(){return `<div class="hd"><div class="brand">${ic('sun',34)}ऋतु सजग</div><p>Rutu Sajag</p><div class="chips">${['mr','hi','en'].map(l=>`<button class="${S.lang===l?'on':''}" onclick="setLang('${l}')">${LN[l]}</button>`).join('')}</div></div>`}
function onb(){return hd()+`
<h2>${t().q}</h2><div class="sub">${t().qs}</div><div class="grid">${t().r.map((r,i)=>`<button class="role ${S.role===i?'on':''}" onclick="setRole(${i})"><span class="ib" style="background:${RI[i][1]};color:${RI[i][2]}">${ic(RI[i][0],30)}</span>${r}</button>`).join('')}</div>
<button class="cta" onclick="nav('loc')">${t().go}</button><div class="note">${ic('shield',16)} ${t().loc}</div>`}
function loc(){
 const x=t(),u=S.ui;let main='';
 if(u.status==='detected'&&u.pending){
  const p=locParts(u.pending);
  main=`<div class="card"><span class="ib" style="background:#e3eeea;color:#1f4f4b">${ic('pin',26)}</span><div><b>${p.name}</b><div style="font-size:14px;color:var(--mut)">${p.sub||p.district}</div></div></div><button class="cta" style="margin-top:0" onclick="confirmLocation()">${x.lc}</button>`;
 }else{
  const busy=u.status==='detecting';
  main=`<button class="cta" style="margin-top:0" ${busy?'disabled aria-busy="true"':''} onclick="useMyLocation()">${busy?x.ld:x.lu}</button>`
   +(busy?`<div class="sms">${ic('pin',22)} ${x.lhint}</div>`:'')
   +(u.status==='error'?`<div class="warn" style="font-size:14.5px;margin-top:12px" role="alert">${x[u.msg]}</div>`:'');
 }
 return hd()+`<h2>${x.lq}</h2><div class="sub">${x.lqs}</div>${main}
<h3>${x.lm}</h3><div class="sub" style="margin-bottom:10px">${GAZ.state[S.lang]} › ${GAZ.district[S.lang]}</div>`
 +GAZ.places.map(p=>`<button class="card" onclick="pickPlace('${p.id}')"><span class="ib" style="background:#e3eeea;color:#1f4f4b">${ic('pin',24)}</span>${p.name[S.lang]}</button>`).join('')}
function home(){const x=t(),{w,g,risk}=view();
 return topbar()+`<div class="dng"><div class="t">${ic('warn',24)} ${hazHead(risk)}</div><div class="big">${hazBig(risk,w)}</div><p>${g.adv}</p><div class="row"><button onclick="nav('guide')">${x.full}</button><button class="v" aria-label="Read aloud" onclick="say()">${ic('spk',24)}</button></div></div>
<div class="st"><div>${x.hum}<b>${N(w.humidity)}%</b></div><div>${x.wnd}<b>${N(w.windKmh)} km/h</b></div><div>${x.rn}<b>${N(w.rainPct)}%</b></div></div>
<h3>${x.n5}</h3><div class="days">${w.daily.map((v,i)=>`<div class="d ${i?'':'on'}">${x.dy[i]}${w.cloudy[i]?`<span style="display:block;margin-top:4px;color:var(--mut)">${ic('cloud',20)}</span>`:'<span class="dot"></span>'}<b>${N(v)}°</b></div>`).join('')}</div>
<h3>${x.care}</h3><div class="card"><span class="ib" style="background:#fdecc8;color:#d99a14">${ic('sun',26)}</span>${g.c1}</div><div class="card"><span class="ib" style="background:#e3eeea;color:#1f4f4b">${ic('drop',26)}</span>${g.c2}</div>
<div class="sos"><button style="background:var(--red);color:#fff" onclick="location.href='tel:${CFG.EMERGENCY_NUMBER}'">${ic('phone',20)} ${N(CFG.EMERGENCY_NUMBER)}</button><button style="background:var(--g2);color:var(--g)" onclick="openHealthCentres()">${ic('pin',20)} ${x.hc}</button></div>
<div class="sms">${ic('msg',22)} ${x.sms}</div>`}
function activeHazards(){const{risk}=view();return Object.keys(risk.all).filter(h=>risk.all[h]>0).sort((a,b)=>risk.all[b]-risk.all[a])}
function alerts(){const x=t(),{w}=view(),hs=activeHazards(),col={4:'var(--dred)',3:'var(--dred)',2:'var(--red)',1:'var(--amb)'},tm=w.asOf?N(String(w.asOf).slice(11,16)):'';
 return `<div class="top"><h1>${x.nt}</h1></div>`+(hs.length?hs.map(h=>{const r={hazard:h,health:[]},lv=view().risk.all[h];
  return `<button class="nt" style="border-left-color:${col[lv]}" onclick="nav('${h==='lightning'?'live':'guide'}')"><b>${hazHead(r)}</b><span>${guidanceService(r,S.role==null?2:S.role,S.lang).adv}</span><em>${tm}</em></button>`}).join('')
 :`<div class="card">${x.noal}</div>`)}
function live(){const x=t();
 return `<div class="live"><div class="bar"><span class="pill"><s></s>${view().risk.all.lightning>0?x.la:x.dp}</span><span>${locDistrict()}</span></div><div class="mid"><div class="ring">${ic('bolt',46)}</div><div style="font-size:14px;letter-spacing:.5px;color:#f3c9c1;font-weight:700">${x.lt}</div><h1>${x.lh}</h1><p>${x.lb}</p><span class="tm" id="tm">${fmtTime(remaining())}</span></div>
<div class="sheet"><h4>${x.lw}</h4><ul style="padding:0">${x.ls.map((s,i)=>`<li><b>${N(i+1)}</b>${s}</li>`).join('')}</ul><button class="safe ${S.safe?'ok':''}" onclick="markSafe()">${S.safe?x.sd:x.sf}</button><div class="fam">${S.safe?x.fm2:x.fm}</div></div></div>`}
function guide(){const x=t(),{w,g,risk}=view(),c=['var(--red)','var(--g)','var(--amb)'];
 return `<div class="gt"><button class="back" aria-label="Back" onclick="nav('home')">${ic('back')}</button><h1>${x.gt}</h1></div><div class="card" style="margin-bottom:6px"><span class="ib" style="background:#fdecc8;color:#d99a14">${ic('sun',28)}</span><div><b>${risk.hazard==='heat'?x.gs.replace('{t}',N(w.tempC)).replace('{r}',roleName()):hazHead(risk)+(roleName()?' · '+roleName():'')}</b></div></div><div class="ai">${S.expl||x.ai}</div>
<h3 style="color:var(--mut)">${x.gn}</h3>${g.g.map((s,i)=>`<div class="step" style="border-left-color:${c[i%3]}"><span style="color:${c[i%3]}">${ic(s[0],28)}</span><div><b>${s[1]}</b><span>${s[2]}</span></div></div>`).join('')}
<h3 style="color:var(--mut)">${x.sy}</h3><div class="warn">${x.sb}<button onclick="openHealthCentres()">${x.hcs}</button></div>`}
function fam(){const x=t(),d=S.famDraft,inp='style="width:100%;border:0;background:transparent;font:inherit;color:inherit;outline:none"';
 return `<div class="gt"><button class="back" aria-label="Back" onclick="nav('prof')">${ic('back')}</button><h1>${x.fh}</h1></div>`
 +S.family.map((f,i)=>`<div class="card" style="justify-content:space-between"><div><b>${esc(f.name)}</b><div style="font-size:14px;color:var(--mut)">${esc(f.phone)}</div></div><button style="background:var(--g2);color:var(--g);border-radius:12px;padding:8px 12px;font:inherit" onclick="delFam(${i})">${x.fdel}</button></div>`).join('')
 +`<div class="card"><input id="fnm" ${inp} maxlength="40" placeholder="${x.fn}" value="${esc(d.n)}"></div><div class="card"><input id="fph" ${inp} inputmode="tel" maxlength="16" placeholder="${x.fp}" value="${esc(d.p)}"></div>`
 +(S.famErr?`<div class="warn" role="alert">${x.fbad}</div>`:'')+`<button class="cta" onclick="addFam()">${x.fa}</button><div class="sms">${ic('msg',22)} ${x.fnote}</div>`}
function prof(){const x=t();
 return `<div class="top"><h1>${x.tb[3]}</h1></div>`+x.pf.map((f,i)=>{
  const val=i==0?locLabel():i==1?(roleName()||x.rn):i==2?LN[S.lang]:famLabel();
  const inner=`<span style="color:var(--mut);font-size:14px">${f}</span><b>${esc(val)}</b>`;
  return i==0||i==3?`<button class="card" style="justify-content:space-between" onclick="${i?"nav('fam')":'changeLocation()'}">${inner}</button>`
              :`<div class="card" style="justify-content:space-between">${inner}</div>`}).join('')
 +`<div class="chips" style="margin-top:6px">${['mr','hi','en'].map(l=>`<button style="background:${S.lang===l?'var(--g)':'var(--g2)'};color:${S.lang===l?'#fff':'var(--g)'}" onclick="setLang('${l}')">${LN[l]}</button>`).join('')}</div>`}
