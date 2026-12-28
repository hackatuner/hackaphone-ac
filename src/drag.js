// ---- 1/4-mile drag strip: staging, launch, ghosts, live room and time slip ----
const Drag=(()=>{
const STEP=1/120,DT=.2,LANE_CAR=4.6,MPH=.44704;
const MODES={8:{name:'1/8 Mile',len:201.168},4:{name:'1/4 Mile',len:402.336},2:{name:'1/2 Mile',len:804.672},r40:{name:'Roll Pull 40–130',roll:40,goal:130},r60:{name:'Roll Pull 60–150',roll:60,goal:150}};
const F={active:false,phase:'idle',mode:'4',auto:true,opponent:null,room:null,bests:[],last:null};
let run=null,car_=null,samples=null,acc=0,clock=0,treeAt=0,greenAt=0,nextSend=0,cruise=0;
const mode=()=>MODES[F.mode];

// ---- run codes ------------------------------------------------------------
const b64=s=>btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=s=>new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)));
const fin=(x,lo,hi)=>typeof x==='number'&&isFinite(x)&&x>=lo&&x<=hi;
const EXTRA=['s60','s330','e8','m8','e4','m4','r1','r2','r3'];
function checkRun(o){const k=o&&Object.hasOwn(MODES,o.m??'4')?String(o.m??'4'):null,roll=k&&MODES[k].roll;
 if(!o||o.v!==1||!k||!fin(o.et,roll?0:3,200)||!fin(o.rt,-5,60)||!fin(o.mph,1,600)||!Array.isArray(o.d)||o.d.length<2||o.d.length>600||!o.d.every(x=>fin(x,0,90000)))throw new Error('That run code is damaged or from something else.');
 const r={v:1,m:k,n:String(o.n||'Opponent').slice(0,40),c:/^#[0-9a-f]{6}$/i.test(o.c)?o.c:'#35e0ff',hp:fin(o.hp,0,9999)?o.hp:0,rt:o.rt,et:o.et,mph:o.mph,d:o.d,foul:!!o.foul};
 for(const key of EXTRA)r[key]=fin(o[key],0,600)?o[key]:0;return r}
const encode=r=>'HBT-RUN://'+b64(JSON.stringify(r));
function decode(text){const m=/HBT-RUN:\/\/([A-Za-z0-9_-]{20,16000})/.exec(String(text));if(!m)throw new Error('Paste a code that starts with HBT-RUN://');let o;try{o=JSON.parse(unb64(m[1]))}catch{throw new Error('That run code is incomplete.')}return checkRun(o)}
// where the recorded car was, so many seconds after its own launch
function ghostAt(g,t){if(t<=0)return 0;const i=Math.floor(t/DT),d=g.d,n=d.length;if(i>=n-1)return(d[n-1]+(d[n-1]-d[n-2])*(t/DT-(n-1)))/10;return(d[i]+(d[i+1]-d[i])*(t/DT-i))/10}

// ---- the car's numbers, taken from the same .jbeam model as the rest -------------
function carNumbers(){if(!M?.curve?.length||!M.mass||!M.gears.length||!M.fd)return null;const front=M.front??.52,red=M.red;
 return{name:car.info.name,curve:M.curve,hp:Math.round(M.hp),mass:M.mass,gears:M.gears,fd:M.fd,red,r:(M.drive==='FWD'?M.tire.F:M.tire.R).r,
  grip:M.grip*1.25,share:M.drive==='AWD'?1:M.drive==='FWD'?front-.06:Math.min(.75,1-front+.18),launch:Math.min(4500,red*.62),boost:M.boost||0}}

function force(c,gear,rpm){return interp(c.curve,Math.max(rpm,1000))*c.gears[gear]*c.fd*.87/c.r}
function shift(){if(!run||F.phase!=='run'||run.gear>=car_.gears.length-1||run.shift>0)return;run.gear++;run.shift=F.auto?.14:.2;
 if(audio.setup.turbo&&car_.boost>2)audio.blowOff(car_.boost);if(audio.setup.pops){audio.pop();show?.flame(.9)}else show?.flame(.5)}

const wheelRpm=(c,gear,v)=>v/c.r*c.gears[gear]*c.fd*9.549;
// the gear a driver would be cruising in before a roll pull
function rollGear(c,v){let g=Math.min(1,c.gears.length-1);while(g<c.gears.length-1&&wheelRpm(c,g,v)>c.red*.62)g++;return g}
function physics(dt,gas,brake){const c=car_,v=run.v,wheel=wheelRpm(c,run.gear,v);
 // the clutch holds the launch revs until the wheels catch up
 run.clutch=Math.max(0,run.clutch-dt*900);let rpm=Math.max(wheel,run.gear===0?run.clutch:0,850);
 run.shift-=dt;let push=0;run.spin=false;run.cut=false;
 if(run.shift<=0){if(rpm>=c.red){run.cut=true;rpm=c.red-(run.t%.09<.045?0:220)}else push=force(c,run.gear,rpm)*gas}
 const traction=c.grip*c.share*c.mass*9.81*1.05;if(push>traction){run.spin=!mode().roll;push=traction*(mode().roll?1:.93)}
 const drag=.43*v*v+(v>0?.015*c.mass*9.81:0),a=(push-drag)/(c.mass*1.06)-brake*9;
 run.a=a;run.v=Math.max(0,v+a*dt);run.x+=run.v*dt;run.rpm=rpm;
 if(F.auto&&run.shift<=0&&run.gear<c.gears.length-1&&(rpm>=c.red-150||(!run.spin&&rpm>c.red*.6&&force(c,run.gear+1,wheelRpm(c,run.gear+1,v))>push)))shift()}

// ---- staging, the tree and the roll countdown ---------------------------------------
function lamps(){return show?.drag?.lamps}
function darkTree(){const l=lamps();if(l)for(const x of Object.values(l))x.set(false)}
function count(text){const n=$('#count');setText(n,text);n.hidden=!text}
function toIdle(note){F.phase='idle';car_=carNumbers()||car_;const m=mode();
 run={x:0,v:0,a:0,rpm:850,gear:0,shift:0,t:0,clutch:0,spin:false,cut:false,at:{}};cruise=0;
 if(m.roll&&car_){run.v=m.roll*MPH;run.gear=rollGear(car_,run.v);run.rpm=wheelRpm(car_,run.gear,run.v)}
 clock=0;greenAt=treeAt=0;samples=null;darkTree();count('');$('#slip').hidden=true;
 show?.drag?.setMode(m.len,!!m.roll);
 say(note||(m.roll?`Rolling at ${m.roll} MPH. Press GAS (W) for the 3-2-1`:'Hold BRAKE (S) and GAS (W) together to stage'));
 if(F.room){F.room.ready=false;F.room.live=null}}
function say(text){setText($('#dragmsg'),text)}
function startStaging(){car_=carNumbers();if(!car_){say('This setup has no complete engine and gearbox, so it can’t run');return}
 F.phase='staging';clock=0;treeAt=greenAt=0;const l=lamps();if(!mode().roll){l?.pre.set(true,1);if(F.opponent||F.room?.peer)l?.pre.set(true,0)}
 say(F.room?.peer?'Ready. Waiting for your opponent…':mode().roll?'Get ready…':'Staged. Watch the tree, release BRAKE on green')}
function beginTree(delay){if(F.room)Object.assign(F.room,{theirs:false,done:null,live:null});treeAt=clock+delay;
 greenAt=treeAt+(mode().roll?3:1.5);if(!mode().roll){const l=lamps();l?.stage.set(true,1);if(F.opponent||F.room?.peer)l?.stage.set(true,0);say('Release BRAKE on green')}else say('GAS on GO')}
function tree(){if(!greenAt)return;
 if(mode().roll){const left=greenAt-clock;count(left>3?'':left>0?String(Math.ceil(left)):left>-1?'GO!':'');return}
 const l=lamps();if(!l)return;const at=clock-treeAt;l.a1.set(at>=0&&at<.5);l.a2.set(at>=.5&&at<1);l.a3.set(at>=1&&at<1.5);
 l.go.set(clock>=greenAt&&clock<greenAt+2.5,0);if(!(run.launched!==undefined&&run.foul))l.go.set(clock>=greenAt&&clock<greenAt+2.5,1)}
function launch(){run.launched=clock;run.clutch=car_.launch;F.phase='run';run.t=0;samples=[0];
 run.rt=greenAt?clock-greenAt:-9.999;run.foul=!greenAt||clock<greenAt;if(run.foul){lamps()?.foul.set(true,1);if(!greenAt){treeAt=clock;greenAt=clock+1.5}say('RED LIGHT: you left early')}else say('GO!')}
// a roll pull starts its clock on GO; your reaction is when the throttle goes down
function go(){F.phase='run';run.t=0;samples=[0];run.foul=false;run.peak=run.v;run.peakAt=0;say('GO!')}

// the moment a distance or speed was passed, interpolated between two physics steps
function mark(key,value,now,before){if(run.at[key]===undefined&&now>=value){const k=now>before?(now-value)/(now-before):0;run.at[key]={t:run.t-k*STEP,mph:run.v/MPH}}}
const MARKS=[['s60',18.288],['s330',100.584],['e8',201.168],['e4',402.336],['e2',804.672]],SPEEDS=[60,100,130,150];
function advance(dt){clock+=dt;const gas=Math.max(rev.keyGas?1:0,rev.padGas?1:0),brake=Math.max(rev.keyBrake?1:0,rev.padBrake?1:0),m=mode();
 if(!car_){if(F.phase==='idle'&&gas)startStaging();return}
 if(m.roll&&(F.phase==='idle'||F.phase==='staging'))cruise+=run.v*dt;
 if(F.phase==='idle'){if(m.roll){if(gas){if(!F.room?.peer||F.room.role!==undefined)startStaging()}}
   else{run.rpm+=((gas?car_.red*.45:850)-run.rpm)*Math.min(1,dt*5);if(gas&&brake)startStaging()}}
 else if(F.phase==='staging'){const waiting=F.room?.peer&&!F.room.theirs;
  if(!m.roll){const target=gas?car_.launch+(Math.random()<.5?0:-180):850;run.rpm+=(target-run.rpm)*Math.min(1,dt*9);run.cut=gas&&run.rpm>car_.launch-90&&Math.random()<.3;
   if(run.cut&&Math.random()<.12){audio.pop();show?.flame(.8)}
   if(!gas){send({t:'unready'});toIdle();return}}
  if(!greenAt&&!waiting){if(F.room?.peer){if(F.room.role===0){const delay=m.roll?.6:1+Math.random();send({t:'tree',delay});beginTree(delay)}}else if(clock>.6)beginTree(m.roll?.3:.7+Math.random()*.8)}
  if(m.roll){if(greenAt&&clock>=greenAt)go()}else if(!brake)launch()}
 else if(F.phase==='run'){const x=run.x,v=run.v/MPH;run.t+=dt;
  if(m.roll){if(run.rt===undefined&&gas)run.rt=run.t;
   // cruise control holds the roll speed until you open the throttle
   if(run.rt!==undefined)physics(dt,gas,brake);else{run.x+=run.v*dt;run.a=0}
   for(const s of SPEEDS)if(s>m.roll)mark('v'+s,s,run.v/MPH,v);
   if(run.v>run.peak+.2){run.peak=run.v;run.peakAt=run.t}}
  else{physics(dt,gas,brake);for(const[key,d]of MARKS)if(d<=m.len+.1)mark(key,d,run.x,x)}
  if(run.t>=samples.length*DT)samples.push(Math.round(run.x*10));
  if(m.roll){const stuck=run.rt!==undefined&&run.t-run.peakAt>3;if(run.at.v150||stuck||run.t>55){samples.push(Math.round(run.x*10));finish(run.rt===undefined)}}
  else if(run.x>=m.len){samples.push(Math.round(run.x*10));finish()}else if(run.t>90)finish(true)}
 else{physics(dt,0,m.roll?.45:run.x>m.len+15?.75:.1);if(run.v<.3){run.v=0;run.rpm=850}}}

function record(){const m=mode(),a=run.at,n=(x,d=3)=>x===undefined?0:+x.toFixed(d),t=k=>a[k]?.t,between=(from,to)=>a[to]&&from!==undefined?a[to].t-from:undefined;
 const out={v:1,m:F.mode,n:car_.name.slice(0,40),c:paintHex(),hp:car_.hp,rt:n(run.rt),d:samples,foul:run.foul};
 if(m.roll){out.et=n(between(run.rt,'v'+m.goal));out.mph=n(run.peak/MPH,2)||m.roll;
  out.r1=m.roll===40?n(between(run.rt,'v100')):0;out.r2=n(between(m.roll===60?run.rt:t('v60'),'v130'));out.r3=n(between(t('v100'),'v150'))}
 else{const end=F.mode==='8'?a.e8:F.mode==='4'?a.e4:a.e2;out.et=n(end.t);out.mph=n(end.mph,2);out.s60=n(t('s60'));out.s330=n(t('s330'));out.e8=n(t('e8'));out.m8=n(a.e8?.mph,2);out.e4=n(t('e4'));out.m4=n(a.e4?.mph,2)}
 return out}
function finish(dnf){F.phase='done';count('');run.final=run.t;
 const mine=dnf?null:record();F.last=mine;let best=false;
 if(mine&&!mine.foul&&mine.et){const same=F.bests.filter(r=>r.m===mine.m);best=!same.length||mine.et<same[0].et;
  const keep=[...same,mine].sort((a,b)=>a.et-b.et).slice(0,10);F.bests=[...F.bests.filter(r=>r.m!==mine.m),...keep];api()?.drag_save?.(F.bests);listBests()}
 if(mine&&F.room?.peer)send({t:'done',run:mine});
 slip(mine,best)}

function rival(){return F.room?.peer?F.room.done:F.opponent}
function rows(mine,them){const m=mode(),n=(x,d=3)=>x?x.toFixed(d):'–',both=(label,f)=>[label,mine?f(mine):'–',them?f(them):'–'];
 const at=(e,s)=>r=>r[e]?`${n(r[e])} @ ${n(r[s],1)} mph`:'–';
 const list=[['Car',mine?.n||car_.name,them?.n||'–'],['Peak hp',String(mine?.hp??car_.hp),them?String(them.hp):'–'],
  both('Reaction time',r=>r.rt.toFixed(3)+(r.foul?' RED':''))];
 if(m.roll)list.push(both('40–100 mph',r=>n(r.r1)),both('60–130 mph',r=>n(r.r2)),both('100–150 mph',r=>n(r.r3)),both(`${m.roll}–${m.goal} mph`,r=>n(r.et)),both('Top speed reached',r=>n(r.mph,1)+' mph'));
 else{list.push(both('60 ft',r=>n(r.s60)),both('330 ft',r=>n(r.s330)));
  if(F.mode!=='8')list.push(both('1/8 mile',at('e8','m8')));
  if(F.mode==='2')list.push(both('1/4 mile',at('e4','m4')));
  list.push(both(m.name.toLowerCase(),r=>`${n(r.et)} @ ${n(r.mph,1)} mph`))}
 return list}
function verdict(mine,them){const m=mode();if(!mine)return'Did not finish';
 if(!them)return F.room?.peer?'Waiting for your opponent to finish…':m.roll&&!mine.et?`Solo pull: ${m.goal} mph not reached`:'Solo pass';
 if(mine.foul||them.foul)return !mine.foul||(them.foul&&mine.rt>=them.rt)?'You win on the red light':'You lose on the red light';
 if(!mine.et||!them.et)return mine.et?`You win: your opponent never reached ${m.goal} mph`:them.et?`You lose: you didn’t reach ${m.goal} mph`:`No winner: neither car reached ${m.goal} mph`;
 const a=mine.rt+mine.et,b=them.rt+them.et,win=a<=b,w=win?mine:them,speed=m.roll?m.goal:w.mph;
 return`${win?'You win':'You lose'} by ${Math.abs(a-b).toFixed(3)} s · ${(Math.abs(a-b)*speed*MPH/LANE_CAR).toFixed(1)} car lengths`}
function slip(mine,best){const box=$('#slip'),them=rival(),code=mine?encode(mine):'';
 box.replaceChildren(...[el('h2',{},mode().name.toUpperCase()+' TIME SLIP'),best?el('em',{},'NEW PERSONAL BEST'):null,
  el('table',{},el('tr',{},el('th',{}),el('th',{},'LEFT · You'),el('th',{},'RIGHT · '+(them?them.n:'no opponent'))),
   ...rows(mine,them).map(([label,a,b])=>el('tr',{},el('td',{},label),el('td',{},a),el('td',{},b)))),
  el('p',{},verdict(mine,them)),
  el('div',{class:'bar'},code?el('button',{onclick:e=>copyText(code,e.currentTarget)},'Copy HBT-RUN:// Challenge Code'):null,el('button',{class:'go',onclick:()=>toIdle()},'Stage Again')),
  el('small',{},'Times are estimates from the parts’ .jbeam values, not BeamNG’s physics.')].filter(Boolean));
 box.hidden=false}

// ---- choosing the distance ------------------------------------------------------
function pills(){const roll=mode().roll;for(const b of $('#modes').querySelectorAll('[data-mode]'))b.classList.toggle('on',b.dataset.mode===F.mode||(b.dataset.mode==='roll'&&!!roll));
 const from=$('#rollfrom');from.hidden=!roll;setText(from,roll===60?'60–150 mph':'40–130 mph');
 // in a live room the host picks
 const guest=F.room?.peer&&F.room.role===1;for(const b of $('#modes').children)b.disabled=!!guest}
function setMode(k){if(!Object.hasOwn(MODES,k)||F.phase==='run'||(F.room?.peer&&F.room.role===1))return;F.mode=k;
 if(F.opponent&&F.opponent.m!==k){F.opponent=null;show?.drag?.opponent(null);oppLabel()}
 if(F.room?.peer&&F.room.role===0)send({t:'mode',m:k});
 pills();listBests();toIdle()}

// ---- opponent -------------------------------------------------------------------
const neon=hex=>{const c=[1,3,5].map(i=>parseInt(hex.substr(i,2),16));return Math.max(...c)-Math.min(...c)<70||Math.max(...c)<140?'#35e0ff':hex};
function oppLabel(){const g=F.opponent;setText($('#oppname'),g?`Racing ${g.n} · ${MODES[g.m].name} ${g.et?g.et.toFixed(3)+' s':''}`:'No opponent loaded')}
// a code carries its own distance, so loading one switches to it
function setOpponent(g){if(g&&F.room?.peer){setText($('#oppname'),'Leave the live room to race a ghost');return}if(g&&g.m!==F.mode){F.opponent=null;setMode(g.m)}F.opponent=g;show?.drag?.opponent(g?neon(g.c):null);oppLabel();toIdle()}
function listBests(){const sel=$('#bests'),mine=F.bests.map((r,i)=>[r,i]).filter(([r])=>r.m===F.mode);
 sel.replaceChildren(el('option',{value:''},mine.length?'Race a personal best…':'No saved passes yet'),...mine.map(([r,i])=>el('option',{value:String(i)},`${r.et.toFixed(3)} s @ ${r.mph.toFixed(0)} · ${r.n}`)))}

// ---- live room ------------------------------------------------------------------
function send(msg){const s=F.room?.socket;if(s?.readyState===1)s.send(JSON.stringify(msg))}
function roomNote(t){setText($('#roomnote'),t)}
function leaveRoom(note){const r=F.room;if(!r)return;F.room=null;r.socket.onclose=null;try{r.socket.close()}catch{}show?.drag?.opponent(F.opponent?neon(F.opponent.c):null);roomNote(note||'');setText($('#join'),'Join');oppLabel();pills()}
function join(address,code){leaveRoom();code=code.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,4);address=address.trim().replace(/^ws:\/\//,'')||'127.0.0.1';
 if(code.length!==4){roomNote('The room code is 4 letters or numbers.');return}if(!/:\d+$/.test(address))address+=':8765';
 let socket;try{socket=new WebSocket('ws://'+address)}catch{roomNote('That address isn’t valid.');return}
 const r=F.room={socket,role:0,peer:false,theirs:null,live:null,done:null};roomNote('Connecting…');setText($('#join'),'Leave');
 socket.onopen=()=>send({join:code});
 socket.onerror=socket.onclose=()=>{if(F.room!==r)return;leaveRoom('No connection to that room. Ghost mode still works.');if(F.phase==='staging')toIdle()};
 socket.onmessage=e=>{if(F.room!==r)return;let m;try{m=JSON.parse(e.data)}catch{return}
  if(m.t==='role'){r.role=m.role===1?1:0;roomNote('In room '+code+'. Waiting for your opponent…')}
  else if(m.t==='full')leaveRoom('That room already has two players.');
  else if(m.t==='peer'){r.peer=!!m.on;if(m.on){const c=car?carNumbers():null;send({t:'car',n:c?.name||'Opponent',hp:c?.hp||0,c:paintHex()});if(r.role===0)send({t:'mode',m:F.mode});pills();toIdle()}else{show?.drag?.opponent(null);roomNote('Your opponent left.');oppLabel();pills();toIdle()}}
  else if(m.t==='car'){r.name=String(m.n||'Opponent').slice(0,40);r.hp=fin(m.hp,0,9999)?m.hp:0;show?.drag?.opponent(neon(/^#[0-9a-f]{6}$/i.test(m.c)?m.c:'#35e0ff'));roomNote(`Opponent: ${r.name} · ${r.hp} hp. Stage when ready.`);setText($('#oppname'),`LIVE vs ${r.name} · ${r.hp} hp`)}
  else if(m.t==='ready'){r.theirs=true}
  else if(m.t==='mode'&&r.role===1&&Object.hasOwn(MODES,m.m)){F.mode=m.m;pills();listBests();toIdle()}
  else if(m.t==='unready'){r.theirs=false}
  else if(m.t==='tree'&&F.phase==='staging'&&fin(m.delay,0,5))beginTree(m.delay);
  else if(m.t==='pos'&&fin(m.d,0,9000)&&fin(m.v,0,200))r.live={d:m.d,v:m.v,at:performance.now()};
  else if(m.t==='done'){try{r.done=checkRun(m.run)}catch{return}if(F.phase==='done'&&F.last&&r.done.m===F.mode)slip(F.last,false)}}}

// ---- per frame ------------------------------------------------------------------
let ledsLit=-1;
function step(dt){const d=show?.drag;if(!d){exit();return}
 if(F.room?.peer&&F.phase==='staging'&&!F.room.ready){F.room.ready=true;send({t:'ready'})}
 acc=Math.min(.1,acc+dt);while(acc>=STEP){acc-=STEP;advance(STEP)}
 if(greenAt)tree();
 const m=mode(),s=d.state;s.dist=cruise+run.x;s.speed=run.v;s.accel=run.a;s.spin=run.spin&&F.phase==='run';s.wheel=(s.spin?run.rpm/(car_.gears[run.gear]*car_.fd)/9.549:run.v/(car_?.r||.33))||0;
 // opponent: live from the room, otherwise the recorded ghost counted from green
 const live=F.room?.peer?F.room.live:null;
 const waiting=F.phase==='idle'||F.phase==='staging';
 if(F.room?.peer){if(live&&!waiting){const age=Math.min(.4,(performance.now()-live.at)/1000);s.opp=cruise+live.d+live.v*age;s.oppSpeed=live.v}else{s.opp=cruise;s.oppSpeed=waiting?run.v:0}
  if(!waiting&&clock>=nextSend){nextSend=clock+.08;send({t:'pos',d:+run.x.toFixed(2),v:+run.v.toFixed(2)})}}
 else{const g=F.opponent,since=g&&greenAt?clock-greenAt-(m.roll?0:g.rt):-1;
  if(g&&since>0){const at=cruise+ghostAt(g,since);s.oppSpeed=Math.max(0,(at-s.opp)/Math.max(dt,.001));s.opp=Math.min(at,cruise+(m.len||1e9)+120)}
  else{s.opp=cruise;s.oppSpeed=waiting?run.v:0}}
 // the same engine sound, pedals and tach as in the garage
 const gas=rev.keyGas||rev.padGas?1:0,brake=rev.keyBrake||rev.padBrake?1:0,c=car_,red=c?.red||M?.red||7000;
 const cruising=m.roll&&(waiting||(F.phase==='run'&&run.rt===undefined));
 rev.rpm=run.rpm;rev.gas=F.phase==='done'?0:cruising?.22:gas;rev.brake=brake;rev.cut=run.cut||run.shift>0?.02:0;
 rev.boost+=((c?.boost||0)*(F.phase==='staging'?gas*.7:rev.gas*Math.min(1,Math.max(0,(run.rpm-1700)/2300)))-rev.boost)*Math.min(1,dt*6);
 show.setBrake(brake);audio.update(rev.rpm,rev.gas,rev.boost,rev.cut>0);
 $('#gas').style.setProperty('--v',gas*100+'%');$('#brake').style.setProperty('--v',brake*100+'%');
 tach(red,audio.kind==='Electric');
 setText($('#dspeed'),String(Math.round(run.v*2.23694)));setText($('#dgear'),!m.roll&&waiting?'1':String(run.gear+1));
 setText($('#dtime'),(waiting?0:run.final??run.t).toFixed(3)+' s · '+Math.round((m.len?Math.min(run.x,m.len):run.x)*3.28084)+' ft');
 const lit=Math.max(0,Math.min(10,Math.ceil((run.rpm/red-.6)/.038)));if(lit!==ledsLit){ledsLit=lit;[...$('#leds').children].forEach((x,i)=>x.classList.toggle('on',i<lit))}}

// ---- entering and leaving -------------------------------------------------------
async function enter(){if(F.active)return;if(!car||!show?.meshes?.length){$('#msg3d').textContent='Pick a car and wait for its 3D model first';return}
 testReset();if(!show.dragEnter())return;F.active=true;car_=carNumbers();$('#studio').classList.add('dragging');$('#draghud').hidden=false;wake();
 if(!F.bests.length){try{F.bests=((await api()?.drag_bests?.())||[]).map(checkRun)}catch{F.bests=[]}}
 if(!F.active)return;pills();listBests();rev.auto=rev.two=false;$('#two').classList.remove('on');$('#auto').classList.remove('on');
 if(F.opponent)show.drag.opponent(neon(F.opponent.c));toIdle()}
function exit(){if(!F.active)return;F.active=false;count('');leaveRoom();show?.dragExit();$('#studio').classList.remove('dragging');$('#draghud').hidden=true;$('#slip').hidden=true;rev.rpm=850;rev.boost=0;rev.cut=0}

$('#dragbtn').onclick=e=>{e.currentTarget.blur();enter()};$('#dragexit').onclick=exit;
$('#modes').onclick=e=>{const b=e.target.closest('button');if(!b)return;b.blur();setMode(b.id==='rollfrom'?(F.mode==='r40'?'r60':'r40'):b.dataset.mode==='roll'?(mode().roll?F.mode:'r40'):b.dataset.mode)};
$('#dauto').onclick=e=>{F.auto=!F.auto;e.currentTarget.classList.toggle('on',F.auto);e.currentTarget.blur()};
$('#paddle').onclick=e=>{wake();shift();e.currentTarget.blur()};
$('#loadrun').onclick=()=>{try{setOpponent(decode($('#code').value));$('#code').value=''}catch(e){setText($('#oppname'),e.message)}};
$('#bests').onchange=e=>{const r=F.bests[+e.target.value];if(e.target.value!==''&&r)setOpponent(r);e.target.blur()};
$('#clearopp').onclick=()=>setOpponent(null);
$('#join').onclick=()=>F.room?leaveRoom():join($('#raddr').value,$('#rcode').value);
$('#host').onclick=async()=>{const r=await api()?.host_room?.();if(!r||r.error){roomNote(r?.error||'Hosting works in the desktop app.');return}
 const code=$('#rcode').value||Array.from({length:4},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.random()*32|0]).join('');$('#rcode').value=code;join('127.0.0.1:'+r.port,code);
 setTimeout(()=>roomNote(`Hosting room ${code.toUpperCase()}. Your friend joins ${r.addresses.join(' or ')}`),600)};
addEventListener('keydown',e=>{if(!F.active||e.repeat||typing(e))return;if(e.key==='Shift'||e.key==='e'||e.key==='E'||e.key==='ArrowRight'){e.preventDefault();wake();shift()}});
Object.assign(F,{enter,exit,step,encode,decode,setOpponent,setMode,shift,MODES});
return Object.defineProperties(F,{run:{get:()=>run},clock:{get:()=>clock},green:{get:()=>greenAt}})
})();
