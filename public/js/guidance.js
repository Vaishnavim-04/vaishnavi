/* ---------- GUIDANCE: verified action library. Engine picks the hazard; AI may only reword these. ---------- */
const ACT={
 shelter:['home',"सुरक्षित पक्क्या इमारतीत जा","पक्के भवन के अंदर जाएँ","Go inside a sturdy building"],
 notree:['shield',"झाडाखाली किंवा उघड्यावर थांबू नका","पेड़ के नीचे या खुले में न रुकें","Don't stand under trees or in the open"],
 leave:['warn',"शेत व धातूच्या अवजारांपासून दूर व्हा","खेत और धातु के औज़ार से दूर हों","Leave the field; keep away from metal tools"],
 ani_in:['cow',"जनावरांना गोठ्यात आणा","पशुओं को बाड़े में लाएँ","Bring animals into a shelter"],
 ani_hi:['cow',"जनावरे उंच, कोरड्या जागी बांधा","पशुओं को ऊँची सूखी जगह बाँधें","Move animals to high, dry ground"],
 noflood:['warn',"पुराच्या पाण्यातून चालू किंवा गाडी नेऊ नका","बाढ़ के पानी में न चलें, गाड़ी न ले जाएँ","Don't walk or drive through flood water"],
 high:['pin',"उंच जागी जा","ऊँची जगह पर जाएँ","Move to higher ground"],
 clean:['drop',"पाणी उकळून किंवा शुद्ध करून प्या","पानी उबालकर या साफ़ करके पिएँ","Drink boiled or treated water"],
 secure:['shield',"सैल वस्तू व पत्रे बांधून ठेवा","ढीली चीज़ें और छत की चादरें बाँधें","Secure loose items and roof sheets"],
 stop:['clock',"बाहेरचे काम थांबवा","बाहर का काम रोकें","Pause outdoor work"],
 em:['phone',"108 नंबर जवळ ठेवा","108 नंबर पास रखें","Keep 108 ready"],
 water:['drop',"भरपूर पाणी प्या","खूब पानी पिएँ","Drink plenty of water"],
 watch:['bell',"हवामान सूचना पाहत राहा","मौसम की सूचना देखते रहें","Keep checking weather alerts"]};
const HAZ={
 none:{tag:["सध्या मोठा धोका नाही","अभी बड़ा खतरा नहीं","No major hazard now"],adv:["आज मोठा हवामान धोका नाही. पाणी प्या व सूचना पाहत राहा.","आज बड़ा मौसम खतरा नहीं है। पानी पिएँ और सूचनाएँ देखते रहें।","No major weather hazard now. Drink water and keep checking alerts."],
  big:null,act:[['water','watch','em'],['water','watch','em'],['water','watch','em'],['water','watch','em']]},
 lightning:{tag:["विजांचा धोका","बिजली गिरने का खतरा","Lightning risk"],big:["विजांसह वादळ शक्य","गरज-चमक के साथ तूफ़ान संभव","Thunderstorm likely"],
  adv:["विजा चमकत असतील तर लगेच सुरक्षित इमारतीत जा.","बिजली चमके तो तुरंत सुरक्षित भवन में जाएँ।","If lightning is near, go into a safe building right away."],
  act:[['leave','shelter','notree'],['leave','shelter','notree'],['shelter','notree','em'],['ani_in','leave','shelter']]},
 rain:{tag:["अतिवृष्टी / पुराचा धोका","भारी बारिश / बाढ़ का खतरा","Heavy rain / flood risk"],big:["अतिवृष्टीची शक्यता","भारी बारिश की संभावना","Heavy rain expected"],
  adv:["पूर आणि पाणी साचण्याचा धोका आहे. उंच, सुरक्षित जागी रहा.","बाढ़ और जलभराव का खतरा है। ऊँची सुरक्षित जगह रहें।","Flooding and waterlogging are possible. Stay on higher, safe ground."],
  act:[['stop','high','noflood'],['noflood','high','secure'],['high','clean','noflood'],['ani_hi','noflood','clean']]},
 wind:{tag:["जोरदार वाऱ्याचा धोका","तेज़ हवा का खतरा","Strong wind risk"],big:["जोरदार वारे अपेक्षित","तेज़ हवाएँ संभव","Strong winds expected"],
  adv:["जोरदार वाऱ्यामुळे सैल वस्तू उडू शकतात. सुरक्षित रहा.","तेज़ हवा से ढीली चीज़ें उड़ सकती हैं। सुरक्षित रहें।","Strong winds can blow objects around. Stay safe indoors."],
  act:[['stop','shelter','secure'],['secure','stop','notree'],['secure','shelter','em'],['ani_in','secure','shelter']]}};
const HEALTH={ /* NON-DIAGNOSTIC. Demo rules - need medical / district-health validation. */
 heat:["उष्माघाताचा धोका वाढला आहे - पाणी प्या, सावलीत थांबा","गर्मी से बीमारी का खतरा बढ़ा है - पानी पिएँ, छाया में रहें","Risk of heat illness is elevated - drink water, stay in shade"],
 mosquito:["पावसानंतर डासांचा धोका वाढू शकतो - पाणी साचू देऊ नका","बारिश के बाद मच्छरों का खतरा बढ़ सकता है - पानी जमा न होने दें","Mosquito risk may rise after rain - don't let water stand"],
 water:["पुरानंतर दूषित पाण्याचा धोका - पाणी उकळून प्या","बाढ़ के बाद दूषित पानी का खतरा - पानी उबालकर पिएँ","Waterborne-illness risk after flooding - boil drinking water"],
 snake:["पावसाळ्यात सर्पदंशाचा धोका - अंधारात बूट घाला, काठी वापरा","बरसात में साँप का खतरा - अँधेरे में जूते पहनें, लाठी रखें","Snakebite risk in monsoon - wear boots, use a stick in the dark"]};
const HEALTH_NOTE=["डेमो सल्ला - आरोग्य विभागाकडून पडताळणी आवश्यक","डेमो सलाह - स्वास्थ्य विभाग से सत्यापन ज़रूरी","Demo advisory - needs district-health validation"];
const LI={mr:0,hi:1,en:2};
function guidanceService(risk,role,lang){
 const i=LI[lang],h=risk.hazard;let g;
 if(h==='heat')g=JSON.parse(JSON.stringify(GUIDE[lang][role]));
 else{const hz=HAZ[h],a=hz.act[role].map(k=>[ACT[k][0],ACT[k][1+i],'']);g={adv:hz.adv[i],c1:a[0][1],c2:a[1][1],g:a}}
 risk.health.slice(0,1).forEach(k=>g.g.push(['warn',HEALTH[k][i],HEALTH_NOTE[i]]));
 return g;
}
const hazHead=r=>r.hazard==='heat'?t().tag:HAZ[r.hazard].tag[LI[S.lang]];
const hazBig=(r,w)=>r.hazard==='heat'||!HAZ[r.hazard].big?t().now.replace('{t}',N(w.tempC)):HAZ[r.hazard].big[LI[S.lang]];
