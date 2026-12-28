// ---- 1/4-mile drag strip: staging, launch, ghosts, live room and time slip ----
const Drag=(()=>{
const QM=402.336,MARK60=18.288,EIGHTH=201.168,STEP=1/120,DT=.2,LANE_CAR=4.6;
const F={active:false,phase:'idle',auto:true,opponent:null,room:null,bests:[],last:null};
let run=null,car_=null,samples=null,acc=0,clock=0,treeAt=0,greenAt=0,oppT=0,nextSend=0;

// ---- run codes ------------------------------------------------------------
const b64=s=>btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const unb64=s=>new TextDecoder().decode(Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0)));
const fin=(x,lo,hi)=>typeof x==='number'&&isFinite(x)&&x>=lo&&x<=hi;
function checkRun(o){if(!o||o.v!==1||!fin(o.et,3,90)||!fin(o.rt,-5,60)||!fin(o.mph,1,600)||!Array.isArray(o.d)||o.d.length<2||o.d.length>500||!o.d.every(x=>fin(x,0,9000)))throw new Error('That run code is damaged or from something else.');
 return{v:1,n:String(o.n||'Opponent').slice(0,40),c:/^#[0-9a-f]{6}$/i.test(o.c)?o.c:'#35e0ff',hp:fin(o.hp,0,9999)?o.hp:0,rt:o.rt,et:o.et,mph:o.mph,s60:fin(o.s60,0,60)?o.s60:0,e8:fin(o.e8,0,60)?o.e8:0,m8:fin(o.m8,0,600)?o.m8:0,d:o.d,foul:!!o.foul}}
const encode=r=>'HBT-RUN://'+b64(JSON.stringify(r));
function decode(text){const m=/HBT-RUN:\/\/([A-Za-z0-9_-]{20,12000})/.exec(String(text));if(!m)throw new Error('Paste a code that starts with HBT-RUN://');let o;try{o=JSON.parse(unb64(m[1]))}catch{throw new Error('That run code is incomplete.')}return checkRun(o)}
// where the recorded car was, so many seconds after its own launch
function ghostAt(g,t){if(t<=0)return 0;const i=Math.floor(t/DT),d=g.d,n=d.length;if(i>=n-1)return(d[n-1]+(d[n-1]-d[n-2])*(t/DT-(n-1)))/10;return(d[i]+(d[i+1]-d[i])*(t/DT-i))/10}

// ---- the car's numbers, taken from the same .jbeam model as the rest -------------
function carNumbers(){if(!M?.curve?.length||!M.mass||!M.gears.length||!M.fd)return null;const front=M.front??.52,red=M.red;
 return{name:car.info.name,curve:M.curve,hp:Math.round(M.hp),mass:M.mass,gears:M.gears,fd:M.fd,red,r:(M.drive==='FWD'?M.tire.F:M.tire.R).r,
  grip:M.grip*1.25,share:M.drive==='AWD'?1:M.drive==='FWD'?front-.06:Math.min(.75,1-front+.18),launch:Math.min(4500,red*.62),boost:M.boost||0}}

function force(c,gear,rpm){return interp(c.curve,Math.max(rpm,1000))*c.gears[gear]*c.fd*.87/c.r}
function shift(){if(!run||F.phase!=='run'||run.gear>=car_.gears.length-1||run.shift>0)return;run.gear++;run.shift=F.auto?.14:.2;
 if(audio.setup.turbo&&car_.boost>2)audio.blowOff(car_.boost);if(audio.setup.pops){audio.pop();show?.flame(.9)}else show?.flame(.5)}

function physics(dt,gas,brake){const c=car_,v=run.v,wheel=v/c.r*c.gears[run.gear]*c.fd*9.549;
 // the clutch holds the launch revs until the wheels catch up
 run.clutch=Math.max(0,run.clutch-dt*900);let rpm=Math.max(wheel,run.gear===0?run.clutch:0,850);
 run.shift-=dt;let push=0;run.spin=false;run.cut=false;
 if(run.shift<=0){if(rpm>=c.red){run.cut=true;rpm=c.red-(run.t%.09<.045?0:220)}else push=force(c,run.gear,rpm)*gas}
 const traction=c.grip*c.share*c.mass*9.81*1.05;if(push>traction){run.spin=true;push=traction*.93}
 const drag=.43*v*v+(v>0?.015*c.mass*9.81:0),a=(push-drag)/(c.mass*1.06)-brake*9;
 run.a=a;run.v=Math.max(0,v+a*dt);run.x+=run.v*dt;run.rpm=rpm;
 if(F.auto&&run.shift<=0&&run.gear<c.gears.length-1&&(rpm>=c.red-150||(!run.spin&&rpm>c.red*.6&&force(c,run.gear+1,v/c.r*c.gears[run.gear+1]*c.fd*9.549)>push)))shift()}

// ---- staging and the tree --------------------------------------------------------
function lamps(){return show?.drag?.lamps}
function darkTree(){const l=lamps();if(l)for(const x of Object.values(l))x.set(false)}
function toIdle(note){F.phase='idle';run={x:0,v:0,a:0,rpm:850,gear:0,shift:0,t:0,clutch:0,spin:false,cut:false,boost:0};clock=0;greenAt=treeAt=0;oppT=0;samples=null;darkTree();say(note||'Hold BRAKE (S) and GAS (W) together to stage');$('#slip').hidden=true;
 if(F.room){F.room.ready=false;F.room.live=null}}
function say(text){setText($('#dragmsg'),text)}
function startStaging(){car_=carNumbers();if(!car_){say('This setup has no complete engine and gearbox, so it can’t run');return}
 F.phase='staging';clock=0;treeAt=greenAt=0;const l=lamps();l?.pre.set(true,1);if(F.opponent||F.room?.peer)l?.pre.set(true,0);say(F.room?.peer?'Staged. Waiting for your opponent…':'Staged. Watch the tree, release BRAKE on green')}
function beginTree(delay){if(F.room)Object.assign(F.room,{theirs:false,done:null,live:null});treeAt=clock+delay;greenAt=treeAt+1.5;const l=lamps();l?.stage.set(true,1);if(F.opponent||F.room?.peer)l?.stage.set(true,0);say('Release BRAKE on green')}
function tree(){const l=lamps();if(!l||!greenAt)return;const at=clock-treeAt;l.a1.set(at>=0&&at<.5);l.a2.set(at>=.5&&at<1);l.a3.set(at>=1&&at<1.5);
 const mine=run.launched;if(clock>=greenAt&&!(mine&&run.foul))l.go.set(clock<greenAt+2.5,1);l.go.set(clock>=greenAt&&clock<greenAt+2.5,0)}
function launch(){run.launched=clock;run.clutch=car_.launch;F.phase='run';run.t=0;samples=[0];run.rpms=[];
 run.rt=greenAt?clock-greenAt:-9.999;run.foul=!greenAt||clock<greenAt;if(run.foul){lamps()?.foul.set(true,1);if(!greenAt){treeAt=clock;greenAt=clock+1.5}say('RED LIGHT: you left early')}else say('GO!')}

function crossing(mark,key,before){if(run[key]===undefined&&run.x>=mark){const k=run.x>before?(run.x-mark)/(run.x-before):0;run[key]=run.t-k*STEP;run[key+'v']=run.v*2.23694}}
function advance(dt){clock+=dt;const gas=Math.max(rev.keyGas?1:0,rev.padGas?1:0),brake=Math.max(rev.keyBrake?1:0,rev.padBrake?1:0);
 if(F.phase==='idle'){run.rpm+=((gas?car_?.red*.45||3500:850)-run.rpm)*Math.min(1,dt*5);if(gas&&brake)startStaging()}
 else if(F.phase==='staging'){const target=gas?car_.launch+(Math.random()<.5?0:-180):850;run.rpm+=(target-run.rpm)*Math.min(1,dt*9);run.cut=gas&&run.rpm>car_.launch-90&&Math.random()<.3;
  if(run.cut&&Math.random()<.12){audio.pop();show?.flame(.8)}
  if(!gas){send({t:'unready'});toIdle();return}
  const waiting=F.room?.peer&&!F.room.theirs;
  if(!greenAt&&!waiting){if(F.room?.peer){if(F.room.role===0){const delay=1+Math.random();send({t:'tree',delay});beginTree(delay)}}else if(clock>.6)beginTree(.7+Math.random()*.8)}
  if(!brake)launch()}
 else if(F.phase==='run'){const before=run.x;run.t+=dt;physics(dt,gas,brake);
  crossing(MARK60,'s60',before);crossing(EIGHTH,'e8',before);crossing(QM,'et',before);
  if(run.t>=samples.length*DT){samples.push(Math.round(run.x*10));run.rpms.push(Math.round(run.rpm/100))}
  if(run.et!==undefined){samples.push(Math.round(run.x*10));finish()}else if(run.t>75)finish(true)}
 else{const before=run.x;physics(dt,0,run.x>QM+15?.75:.1);if(run.v<.3){run.v=0;run.rpm=850}}}

function finish(dnf){F.phase='done';const paint=paintHex();
 const mine=dnf?null:{v:1,n:car_.name.slice(0,40),c:paint,hp:car_.hp,rt:+run.rt.toFixed(3),et:+run.et.toFixed(3),mph:+run.etv.toFixed(2),s60:+run.s60.toFixed(3),e8:+run.e8.toFixed(3),m8:+run.e8v.toFixed(2),d:samples,foul:run.foul};
 F.last=mine;let best=false;
 if(mine&&!mine.foul){best=!F.bests.length||mine.et<F.bests[0].et;F.bests=[...F.bests,mine].sort((a,b)=>a.et-b.et).slice(0,10);api()?.drag_save?.(F.bests);listBests()}
 if(mine&&F.room?.peer)send({t:'done',run:mine});
 slip(mine,best)}

function rival(){return F.room?.peer?F.room.done:F.opponent}
function slip(mine,best){const box=$('#slip'),them=rival(),row=(label,a,b)=>el('tr',{},el('td',{},label),el('td',{},a),el('td',{},b));
 const n=(x,d=3,u='')=>x===undefined||x===null?'–':x.toFixed(d)+u;
 let verdict='';if(mine&&them){const a=mine.foul?1e3-mine.rt:mine.rt+mine.et,b=them.foul?1e3-them.rt:them.rt+them.et,win=a<=b,w=win?mine:them;
  verdict=mine.foul||them.foul?(win?'You win: opponent red-lit or you left later':'You lose on the red light'):`${win?'You win':'You lose'} by ${Math.abs(a-b).toFixed(3)} s · ${(Math.abs(a-b)*w.mph*.44704/LANE_CAR).toFixed(1)} car lengths`}
 else if(mine)verdict=F.room?.peer?'Waiting for your opponent to finish…':'Solo pass';
 else verdict='Did not finish';
 const code=mine?encode(mine):'';
 box.replaceChildren(...[el('h2',{},'1/4-MILE TIME SLIP'),best?el('em',{},'NEW PERSONAL BEST'):null,
  el('table',{},el('tr',{},el('th',{}),el('th',{},'LEFT · You'),el('th',{},'RIGHT · '+(them?them.n:'no opponent'))),
   row('Car',mine?.n||car_.name,them?.n||'–'),row('Peak hp',String(mine?.hp??car_.hp),them?String(them.hp):'–'),
   row('Reaction time',mine?n(mine.rt)+(mine.foul?' RED':''):'–',them?n(them.rt)+(them.foul?' RED':''):'–'),row('60 ft',n(mine?.s60),n(them?.s60)),
   row('1/8 mile',mine?`${n(mine.e8)} @ ${n(mine.m8,1)} mph`:'–',them?`${n(them.e8)} @ ${n(them.m8,1)} mph`:'–'),
   row('1/4 mile',mine?`${n(mine.et)} @ ${n(mine.mph,1)} mph`:'–',them?`${n(them.et)} @ ${n(them.mph,1)} mph`:'–')),
  el('p',{},verdict),
  el('div',{class:'bar'},code?el('button',{onclick:e=>copyText(code,e.currentTarget)},'Copy HBT-RUN:// Challenge Code'):null,el('button',{class:'go',onclick:()=>toIdle()},'Stage Again')),
  el('small',{},'Times are estimates from the parts’ .jbeam values, not BeamNG’s physics.')].filter(Boolean));
 box.hidden=false}

// ---- opponent -------------------------------------------------------------------
const neon=hex=>{const c=[1,3,5].map(i=>parseInt(hex.substr(i,2),16));return Math.max(...c)-Math.min(...c)<70||Math.max(...c)<140?'#35e0ff':hex};
function oppLabel(){const g=F.opponent;setText($('#oppname'),g?`Racing ${g.n} · ${g.et.toFixed(3)} s`:'No opponent loaded')}
function setOpponent(g){F.opponent=g;show?.drag?.opponent(g?neon(g.c):null);oppLabel();toIdle()}
function listBests(){const sel=$('#bests');sel.replaceChildren(el('option',{value:''},F.bests.length?'Race a personal best…':'No saved passes yet'),...F.bests.map((r,i)=>el('option',{value:String(i)},`${r.et.toFixed(3)} s @ ${r.mph.toFixed(0)} · ${r.n}`)))}

// ---- live room ------------------------------------------------------------------
function send(msg){const s=F.room?.socket;if(s?.readyState===1)s.send(JSON.stringify(msg))}
function roomNote(t){setText($('#roomnote'),t)}
function leaveRoom(note){const r=F.room;if(!r)return;F.room=null;r.socket.onclose=null;try{r.socket.close()}catch{}show?.drag?.opponent(F.opponent?neon(F.opponent.c):null);roomNote(note||'');setText($('#join'),'Join');oppLabel()}
function join(address,code){leaveRoom();code=code.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,4);address=address.trim().replace(/^ws:\/\//,'')||'127.0.0.1';
 if(code.length!==4){roomNote('The room code is 4 letters or numbers.');return}if(!/:\d+$/.test(address))address+=':8765';
 let socket;try{socket=new WebSocket('ws://'+address)}catch{roomNote('That address isn’t valid.');return}
 const r=F.room={socket,role:0,peer:false,theirs:null,live:null,done:null};roomNote('Connecting…');setText($('#join'),'Leave');
 socket.onopen=()=>send({join:code});
 socket.onerror=socket.onclose=()=>{if(F.room!==r)return;leaveRoom('No connection to that room. Ghost mode still works.');if(F.phase==='staging')toIdle()};
 socket.onmessage=e=>{if(F.room!==r)return;let m;try{m=JSON.parse(e.data)}catch{return}
  if(m.t==='role'){r.role=m.role===1?1:0;roomNote('In room '+code+'. Waiting for your opponent…')}
  else if(m.t==='full')leaveRoom('That room already has two players.');
  else if(m.t==='peer'){r.peer=!!m.on;if(m.on){const c=car?carNumbers():null;send({t:'car',n:c?.name||'Opponent',hp:c?.hp||0,c:paintHex()});toIdle()}else{show?.drag?.opponent(null);roomNote('Your opponent left.');oppLabel();toIdle()}}
  else if(m.t==='car'){r.name=String(m.n||'Opponent').slice(0,40);r.hp=fin(m.hp,0,9999)?m.hp:0;show?.drag?.opponent(neon(/^#[0-9a-f]{6}$/i.test(m.c)?m.c:'#35e0ff'));roomNote(`Opponent: ${r.name} · ${r.hp} hp. Stage when ready.`);setText($('#oppname'),`LIVE vs ${r.name} · ${r.hp} hp`)}
  else if(m.t==='ready'){r.theirs=true}
  else if(m.t==='unready'){r.theirs=false}
  else if(m.t==='tree'&&F.phase==='staging'&&fin(m.delay,0,5))beginTree(m.delay);
  else if(m.t==='pos'&&fin(m.d,0,900)&&fin(m.v,0,200))r.live={d:m.d,v:m.v,at:performance.now()};
  else if(m.t==='done'){try{r.done=checkRun(m.run)}catch{return}if(F.phase==='done'&&F.last)slip(F.last,false)}}}

// ---- per frame ------------------------------------------------------------------
let ledsLit=-1;
function step(dt){const d=show?.drag;if(!d){exit();return}
 if(F.room?.peer&&F.phase==='staging'&&!F.room.ready){F.room.ready=true;send({t:'ready'})}
 acc=Math.min(.1,acc+dt);while(acc>=STEP){acc-=STEP;advance(STEP)}
 if(greenAt)tree();
 const s=d.state;s.dist=run.x;s.speed=run.v;s.accel=run.a;s.spin=run.spin&&F.phase==='run';s.wheel=(s.spin?run.rpm/(car_.gears[run.gear]*car_.fd)/9.549:run.v/(car_?.r||.33))||0;
 // opponent: live from the room, otherwise the recorded ghost counted from green
 const live=F.room?.peer?F.room.live:null;
 if(F.room?.peer){if(live){const age=Math.min(.4,(performance.now()-live.at)/1000);s.opp=live.d+live.v*age;s.oppSpeed=live.v}else{s.opp=0;s.oppSpeed=0}
  if(F.phase!=='idle'&&F.phase!=='staging'&&clock>=nextSend){nextSend=clock+.08;send({t:'pos',d:+run.x.toFixed(2),v:+run.v.toFixed(2)})}}
 else if(F.opponent&&greenAt&&clock>greenAt+F.opponent.rt){const t=clock-greenAt-F.opponent.rt,at=ghostAt(F.opponent,t);s.oppSpeed=Math.max(0,(at-s.opp)/Math.max(dt,.001));s.opp=Math.min(at,QM+120)}
 else{s.opp=0;s.oppSpeed=0}
 // the same engine sound, pedals and tach as in the garage
 const gas=rev.keyGas||rev.padGas?1:0,brake=rev.keyBrake||rev.padBrake?1:0,c=car_,red=c?.red||M?.red||7000;
 rev.rpm=run.rpm;rev.gas=F.phase==='done'?0:gas;rev.brake=brake;rev.cut=run.cut||run.shift>0?.02:0;
 rev.boost+=((c?.boost||0)*(F.phase==='staging'?gas*.7:rev.gas*Math.min(1,Math.max(0,(run.rpm-1700)/2300)))-rev.boost)*Math.min(1,dt*6);
 show.setBrake(brake);audio.update(rev.rpm,rev.gas,rev.boost,rev.cut>0);
 $('#gas').style.setProperty('--v',gas*100+'%');$('#brake').style.setProperty('--v',brake*100+'%');
 tach(red,audio.kind==='Electric');
 setText($('#dspeed'),String(Math.round(run.v*2.23694)));setText($('#dgear'),F.phase==='idle'||F.phase==='staging'?'1':String(run.gear+1));
 setText($('#dtime'),(F.phase==='run'?run.t:run.et||0).toFixed(3)+' s · '+Math.round(Math.min(run.x,QM)*3.28084)+' ft');
 const lit=Math.max(0,Math.min(10,Math.ceil((run.rpm/red-.6)/.038)));if(lit!==ledsLit){ledsLit=lit;[...$('#leds').children].forEach((x,i)=>x.classList.toggle('on',i<lit))}}

// ---- entering and leaving -------------------------------------------------------
async function enter(){if(F.active)return;if(!car||!show?.meshes?.length){$('#msg3d').textContent='Pick a car and wait for its 3D model first';return}
 testReset();if(!show.dragEnter())return;F.active=true;car_=carNumbers();$('#studio').classList.add('dragging');$('#draghud').hidden=false;wake();
 if(!F.bests.length){try{F.bests=((await api()?.drag_bests?.())||[]).map(checkRun)}catch{F.bests=[]}}
 if(!F.active)return;listBests();rev.auto=rev.two=false;$('#two').classList.remove('on');$('#auto').classList.remove('on');
 if(F.opponent)show.drag.opponent(neon(F.opponent.c));toIdle()}
function exit(){if(!F.active)return;F.active=false;leaveRoom();show?.dragExit();$('#studio').classList.remove('dragging');$('#draghud').hidden=true;$('#slip').hidden=true;rev.rpm=850;rev.boost=0;rev.cut=0}

$('#dragbtn').onclick=e=>{e.currentTarget.blur();enter()};$('#dragexit').onclick=exit;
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
Object.assign(F,{enter,exit,step,encode,decode,setOpponent,shift});
return Object.defineProperties(F,{run:{get:()=>run},clock:{get:()=>clock},green:{get:()=>greenAt}})
})();
