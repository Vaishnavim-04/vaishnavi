/* ---------- SAFETY ENGINE: deterministic. Weather -> hazard + level. No AI here. ---------- */
const LEVELS=['low','moderate','high','very_high','extreme'];
function lvlFrom(v,arr){let l=0;if(Number.isFinite(v))arr.forEach((x,i)=>{if(v>=x)l=i+1});return l}
function safetyEngine({weather:w,role,activity}){
 const C=SAFETY_CONFIG,n=k=>Number(w[k]);
 const feel=C.heat.useFeelsLike&&Number.isFinite(n('feelsC'))?Math.max(n('tempC'),n('feelsC')):n('tempC');
 let heat=lvlFrom(feel,C.heat.tempC);
 const mid=w.localHour>=C.heat.middayHours[0]&&w.localHour<=C.heat.middayHours[1];
 const outdoor=role===0||role===1||role===3||['field_work','irrigation','machinery','travelling','animal_care'].includes(activity);
 if(heat>=1&&heat<4){if(n('humidity')>=C.heat.humidityBumpPct)heat++;if(mid&&outdoor&&heat<4)heat++}
 const hz={heat,rain:lvlFrom(n('precipMm'),C.rain.mmPerDay),wind:lvlFrom(n('gustKmh'),C.wind.gustKmh),lightning:C.lightning.weatherCodes[w.code]||0};
 const top=C.priority.slice().sort((a,b)=>hz[b]-hz[a]||0)[0],lv=hz[top];
 const m=w.asOf?new Date(w.asOf).getMonth()+1:new Date().getMonth()+1,H=C.health,health=[];
 if(hz.heat>=1)health.push('heat');
 if(n('precipMm')>=H.mosquitoRainMm)health.push('mosquito');
 if(n('precipMm')>=H.waterborneRainMm)health.push('water');
 if(H.snakeMonths.includes(m)&&n('precipMm')>=H.snakeRainMm)health.push('snake');
 return{hazard:lv>0?top:'none',level:LEVELS[lv],levelIndex:lv,all:hz,health};
}
