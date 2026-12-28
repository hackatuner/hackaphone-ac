// ---- dyno, endurance test, blow-up and the tuner assistant --------------------
const T={mode:'idle',t:0,temp:88,oil:92,stress:0,wear:0,health:100,hurt:{torque:0,heat:0,rev:0},trace:null,peak:null,note:''};
const limit=(k,d)=>V3.limits?.[k]||d;
const coolingOf=l=>(l?.radiatorArea||.4)*(l?.radiatorEffectiveness||10000);
const heatLimit=()=>Math.min(130,limit('engineBlockTemperatureDamageThreshold',limit('cylinderWallTemperatureDamageThreshold',125)));
// the configuration you started from is the "known good" one that temperatures are measured against
function reference(){const key=car.model+'|'+base.name,clean=!Object.keys(picked).length&&!Object.keys(vars).length;
 if(V3.ref?.key!==key||clean&&V3.limits&&!V3.ref.cool)V3.ref={key,hp:M.hp||200,red:M.red||7000,cool:V3.limits?coolingOf(V3.limits):0};return V3.ref}
const settleTemp=()=>{const r=reference(),cool=coolingOf(V3.limits);return 35+62*((M.hp||200)/r.hp)*((r.cool||cool)/cool)};
const safeRpm=()=>Math.max(reference().red,limit('maxRPM',0))*1.03;

function testReset(){T.mode='idle';T.t=0;T.temp=88;T.oil=92;T.stress=0;T.wear=0;T.health=100;T.hurt={torque:0,heat:0,rev:0};T.trace=null;T.note='';
 show?.repair();$('#failure').hidden=true;testPaint()}
function testStart(mode){if(!car||!M?.curve){return}
 if(T.mode==='blown')return;
 if(T.mode===mode){T.mode='idle';T.note='Stopped';testPaint();return}
 wake();testReset();T.mode=mode;T.temp=92;if(mode==='pull'){T.trace=[];T.peak=null}
 if(show&&show.environmentName!=='dyno')setGarage('dyno');testPaint()}

function fail(){T.mode='blown';T.health=0;const cause=Object.entries(T.hurt).sort((a,b)=>b[1]-a[1])[0][0],nm=Math.round(M.nm),rating=Math.round(limit('maxTorqueRating',0));
 const [what,why,fix]={torque:['Connecting rods let go',`${nm} Nm through a bottom end rated for ${rating} Nm.`,'Fit stronger internals or a stronger block, or turn the wastegate down. The Tuner Assistant can do the second in one click.'],
  heat:['Head gasket blew',`Coolant reached ${Math.round(T.temp)} °C, past the ${Math.round(heatLimit())} °C limit.`,'Fit a bigger radiator, or make less power on this one.'],
  rev:['Valvetrain failed',`Held at ${Math.round(M.red)} rpm, above the ${Math.round(safeRpm())} rpm this engine is happy with.`,'Lower the rev limiter, or fit internals built for more rpm.']}[cause];
 const b=$('#failure');b.hidden=false;b.replaceChildren(el('b',{},'ENGINE FAILURE: '+what),el('p',{},why),el('p',{},'Fix: '+fix),el('small',{},'Simulated from the parts’ .jbeam ratings. It is an estimate, not BeamNG’s own damage physics.'),el('button',{class:'go',onclick:testReset},'Rebuild Engine'));
 audio.failure();show?.blow();testPaint()}

// called every frame by the engine loop; returns the rpm the test is holding, or null when the pedals are in charge
function testStep(dt){if(T.mode==='blown')return 0;if(T.mode==='idle'){T.temp+=(88-T.temp)*dt*.15;T.oil+=(92-T.oil)*dt*.12;T.stress=0;return null}
 T.t+=dt;const red=M.red||7000,from=Math.min(1800,red*.3);
 // the endurance run works like a long climb: from the torque peak to the limiter, a few bounces, shift, repeat
 const peakAt=M.curve.reduce((a,p)=>p[1]>a[1]?p:a)[0],c=T.t%6,climb=Math.min(1,c/4.5),low=Math.min(peakAt,red*.75);
 const rpm=T.mode==='pull'?from+(red-from)*Math.min(1,T.t/8):climb<1?low+(red-low)*climb:red-Math.random()*90;
 const nm=interp(M.curve,rpm),rating=limit('maxTorqueRating',0);
 T.stress=rating?nm/rating*100:0;
 T.temp+=(settleTemp()-T.temp)*dt/(T.mode==='pull'?22:8);T.oil+=(T.temp+12-T.oil)*dt/7;
 const heat=T.temp/heatLimit();
 const hurt={torque:T.stress>=100?14+(T.stress-100)*1.4:0,heat:heat>=1?16+(heat-1)*200:0,rev:rpm>safeRpm()?(rpm/safeRpm()-1)*160:0};
 for(const k in hurt)T.hurt[k]+=hurt[k]*dt;
 T.wear=Math.min(100,T.hurt.rev);T.health=Math.max(0,100-T.hurt.torque-T.hurt.heat-T.hurt.rev);
 if(T.mode==='pull'){T.trace.push([rpm,nm]);
  if(T.t>=8){const hp=M.curve.map(p=>[p[0],p[1]*p[0]/7127]),top=a=>a.reduce((x,p)=>p[1]>x[1]?p:x);T.peak={hp:top(hp),nm:top(M.curve),psi:M.boost};T.mode='idle'}}
 else if(T.t>=60){T.mode='idle';T.note='Survived 60 seconds flat out'}
 if(T.health<=0){fail();return 0}
 testPaint();return rpm}

// the meters are built once and then only updated, so a long pull creates nothing new
let meters=null;
const setText=(node,text)=>{if(node.textContent!==text)node.textContent=text};
function testPaint(){const gauges=$('#gauges');if(!gauges||!M)return;
 if(!meters)meters=['Coolant / oil','Cylinder / boost stress','Over-rev wear','Engine health'].map(name=>{const value=el('b',{}),bar=el('i',{}),box=el('div',{class:'meter'},el('small',{},name),value,bar);gauges.append(box);return{box,value,bar,cls:'',w:''}});
 const rating=limit('maxTorqueRating',0),show_=(m,text,frac,cls)=>{setText(m.value,text);const w=(clampTo(frac,0,1)*100).toFixed(1)+'%';if(w!==m.w)m.bar.style.width=m.w=w;const c='meter'+cls;if(c!==m.cls)m.box.className=m.cls=c};
 const heat=f=>f>=1?' red':f>.85?' hot':'';
 show_(meters[0],Math.round(T.temp)+' / '+Math.round(T.oil)+' °C',T.temp/heatLimit(),heat(T.temp/heatLimit()));
 show_(meters[1],rating?Math.round(T.stress)+' %':'no rating',T.stress/100,heat(T.stress/100));
 show_(meters[2],Math.round(T.wear)+' %',T.wear/100,heat(T.wear/100));
 show_(meters[3],Math.round(T.health)+' %',T.health/100,' health'+(T.health<35?' red':''));
 setText($('#pull'),T.mode==='pull'?'Stop pull':'Run Dyno Pull');setText($('#endure'),T.mode==='endure'?'Lift off':'Endurance Load Test');
 $('#pull').classList.toggle('on',T.mode==='pull');$('#endure').classList.toggle('on',T.mode==='endure');
 const p=T.peak;setText($('#peaks'),T.mode==='pull'?Math.round(T.trace.at(-1)?.[0]||0)+' rpm':p?`Peak ${Math.round(p.hp[1])} hp @ ${p.hp[0]} · ${Math.round(p.nm[1])} Nm @ ${p.nm[0]}${p.psi?' · '+p.psi.toFixed(1)+' psi':''}`:T.note||'Estimate');
 if(T.mode==='pull'||T.mode==='idle'&&T.trace)dyno()}

// ---- tuner assistant ---------------------------------------------------------
const STYLES={
 street:{name:'Street / No-Hesi',camber:[-1.5,-1.2],psi:[32,32],lock:.3,height:[.45,.45],wing:.4,say:'Stable and predictable for traffic: mild camber, normal pressures, a gentle diff.'},
 drift:{name:'Drift',camber:[-4.5,-1],psi:[32,38],lock:.95,height:[.3,.35],wing:.3,say:'Lots of front camber for angle, harder rear tires to break loose, a tight diff.'},
 drag:{name:'Drag / Roll',camber:[0,0],psi:[38,19],lock:1,height:[.6,.35],wing:.15,say:'Flat contact patches, soft rear tires to bite, hard fronts to roll, locked diff.'},
 track:{name:'Track / Grip',camber:[-3,-2],psi:[29,28],lock:.55,height:[.25,.3],wing:.75,say:'Camber for cornering load, low and stiff, more wing.'},
 rally:{name:'Rally',camber:[-1.2,-.8],psi:[26,26],lock:.6,height:[.85,.85],wing:.5,say:'Ride height for bumps, soft pressures, a medium-tight diff.'}};
function detectStyle(){const t=Object.values(chosen).map(k=>k+' '+partName(k)).join(' ').toLowerCase().replace(/_/g,' ');
 const count=re=>(t.match(re)||[]).length;
 const score={drift:count(/drift|angle kit|welded/g)*3,drag:count(/\bdrag\b|drag radial|drag slick|line ?lock|trans ?brake|parachute/g)*3,rally:count(/rally|gravel|offroad|off road/g)*2,track:count(/\btrack\b|\brace\b|semi ?slick|\bslick\b|gt ?wing|roll ?cage/g)};
 const [best,n]=Object.entries(score).sort((a,b)=>b[1]-a[1])[0];return n>=3?best:'street'}
const varsAt=re=>Object.keys(allVars).filter(n=>re.test(n)&&allVars[n][1]==='range'&&num(allVars[n][5])!=null&&num(allVars[n][6])!=null&&val(n)!=null);
const inRange=(n,x)=>clampTo(x,Math.min(allVars[n][5],allVars[n][6]),Math.max(allVars[n][5],allVars[n][6]));
const share=(n,f)=>+allVars[n][5]+(allVars[n][6]-allVars[n][5])*f;
function applyVars(list){for(const[n,x]of list)vars[n]=+inRange(n,x).toFixed(5);testReset();render()}
function openParts(q){tab='parts';partQuery=q;cat='all';render()}
function tips(style){const s=STYLES[style],out=[];
 const add=(title,list,missing,query)=>{const moves=list.filter(([n,x])=>Math.abs(inRange(n,x)-val(n))>1e-3);
  if(list.length){if(moves.length)out.push({title,text:moves.map(([n,x])=>`${label(allVars[n])}: ${fmt(shown(allVars[n],val(n)))} → ${fmt(shown(allVars[n],inRange(n,x)))} ${allVars[n][2]||''}`).join(' · '),apply:moves})}
  else if(missing)out.push({title,text:missing,parts:query})};
 const note=(title,text)=>out.push({title,text});
 const ends=(re,fn)=>['F','R'].flatMap((e,i)=>varsAt(new RegExp(re+'\\w*_'+e+'[LR]?$','i')).slice(0,2).map(n=>[n,fn(n,i)]).filter(x=>x[1]!=null));
 const camber=ends('camber',(n,i)=>{const v=allVars[n];return num(v[9])!=null&&num(v[10])!=null&&Math.max(Math.abs(v[9]),Math.abs(v[10]))<=25?raw(v,s.camber[i]):null});
 if(!camber.length&&varsAt(/camber/i).length)note('Alignment',`This car’s camber sliders have no degree scale, so set them by eye: aim for about ${s.camber[0]}° front and ${s.camber[1]}° rear.`);
 else add('Alignment',camber,'Fit adjustable arms or coilovers to get camber sliders.','coilover');
 add('Tire pressure',ends('tirepressure',(n,i)=>s.psi[i]),null);
 add('Ride height',ends('(spring_?height|ride_?height)',(n,i)=>share(n,s.height[i])),'Fit coilovers to adjust ride height.','coilover');
 add('Differential',varsAt(/lsdlockcoef|difflock/i).map(n=>[n,share(n,s.lock)]),'Fit an adjustable differential to set the lock.','differential');
 const wing=varsAt(/(wing|spoiler)\w*angle|angle\w*(wing|spoiler)/i).map(n=>[n,share(n,s.wing)]);
 add('Aero',wing,s.wing>.6&&!M.aero.wing?'No wing fitted. A wing adds rear stability at speed.':null,'spoiler');
 return out}
// the highest wastegate setting that keeps torque inside the block's rating
function safeBoost(){const n=varsAt(/wastegate/i)[0],rating=limit('maxTorqueRating',0);if(!n)return null;const had=vars[n],v=allVars[n];
 let lo=Math.min(v[5],v[6]),hi=val(n);for(let i=0;i<14;i++){const mid=(lo+hi)/2;vars[n]=mid;if(model().nm>rating*.96)hi=mid;else lo=mid}
 if(had===undefined)delete vars[n];else vars[n]=had;return[n,lo]}
function warnings(){const out=[],rating=limit('maxTorqueRating',0),nm=M.nm||0;
 if(rating&&nm>rating){const fix=safeBoost();out.push({bad:true,title:'Too much torque for the block',text:`${Math.round(nm)} Nm against a ${Math.round(rating)} Nm rating. It will fail under load.`,apply:fix&&[fix],parts:'internals'})}
 if(V3.limits&&M.hp){const t=settleTemp();if(t>heatLimit()-6)out.push({bad:t>=heatLimit(),title:'Cooling is under-spec’d',text:`Flat out this settles near ${Math.round(t)} °C; the limit is ${Math.round(heatLimit())} °C.`,parts:'radiator'})}
 const clutch=limit('lockTorque',0);if(clutch&&nm>clutch)out.push({bad:true,title:'Clutch will slip',text:`It holds ${Math.round(clutch)} Nm and the engine makes ${Math.round(nm)} Nm.`,parts:'clutch'});
 const brake=2*(limit('brakeTorqueF',0)+limit('brakeTorqueR',0));
 if(brake&&M.mass){const g=brake/M.tire.F.r/(M.mass*9.81);if(g<1.1){const n=varsAt(/brakestrength/i)[0];out.push({title:'Brakes are light for this weight',text:`About ${g.toFixed(2)} g of braking force available.`,apply:n&&val(n)<Math.max(allVars[n][5],allVars[n][6])&&[[n,Math.max(allVars[n][5],allVars[n][6])]],parts:'brake'})}}
 if(M.gears.length>1&&M.on.some(x=>x.p.tb)){const drop=Math.min(...M.gears.slice(1).map((g,i)=>M.red*g/M.gears[i]));if(drop<3500)out.push({title:'Gearing drops below boost',text:`A shift at redline lands at ${Math.round(drop)} rpm, under where the turbo is spooled. Closer ratios or a smaller turbo would help.`,parts:'transmission'})}
 return out}
function assistant(){const box=el('details',{class:'card',id:'assist'});box.open=V3.assistOpen!==false;box.ontoggle=()=>V3.assistOpen=box.open;assistantFill(box);return box}
function assistantFill(box=$('#assist')){if(!box||!M)return;
 const auto=detectStyle(),style=V3.style||auto,warn=warnings(),mass=M.mass;
 const pick=el('select',{onchange:e=>{V3.style=e.target.value;assistantFill()}},el('option',{value:''},'Auto: '+STYLES[auto].name),...Object.entries(STYLES).map(([k,s])=>el('option',{value:k},s.name)));pick.value=V3.style||'';
 const row=w=>el('div',{class:'tip'+(w.bad?' bad':'')},el('div',{},el('b',{},w.title),el('small',{},w.text)),w.apply?el('button',{class:'go',onclick:()=>applyVars(w.apply)},'1-Click Auto-Apply'):w.parts?el('button',{onclick:()=>openParts(w.parts)},'Show parts'):null);
 box.replaceChildren(el('summary',{},el('h3',{},'Tuner Assistant'),warn.length?el('em',{},warn.length+(warn.length>1?' warnings':' warning')):null,el('small',{},STYLES[style].name)),
  el('div',{class:'bar'},pick,el('small',{},[M.drive,M.hp&&Math.round(M.hp)+' hp',mass&&Math.round(mass)+' kg',M.hp&&mass&&Math.round(M.hp/mass*1000)+' hp per tonne',audio.kind].filter(Boolean).join(' · '))),
  el('small',{},STYLES[style].say),...warn.map(row),...tips(style).map(row),el('small',{},V3.limits?'':'Block, cooling and brake checks appear once the 3D model has loaded.'))}
