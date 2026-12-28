const $=s=>document.querySelector(s);
function el(t,a={},...k){const e=document.createElement(t);for(const[n,v]of Object.entries(a)){if(n.startsWith('on'))e[n]=v;else if(v!==undefined&&v!==false)e.setAttribute(n,v)}e.append(...k.filter(x=>x!=null));return e}
let car,base,picked,vars,tab='tune',chosen={},allVars={},slots=[];

const api=()=>window.pywebview?.api;
function load(c){const s=el('script',{src:'data/cars/'+c.file+'.js?'+Date.now()});s.onload=async()=>{const data=CAR;data.info=c;if(api())Object.assign(data.configs,await api().my_configs(data.model));car=data;
 const n=Object.keys(car.configs);start(car.configs[car.default]?car.default:n[0]||'');list();s.remove()};document.body.append(s)}
const word=v=>typeof v!=='object'?String(v??'').replace(/^ui\.vehicleconfig\.(?:[a-z]+\.)*?(?:information\.(?:name|type|color)|brand|wheelType|finish|color|type)\./i,'').replace(/^ui\.[a-z0-9_.]*?\.(?=[A-Z0-9])/,''):v&&phrase(v);
function phrase(o){const c=o.ctx||{},t=String(o.txt||'');let out=/\.generic\./.test(t)?['size','type','color'].map(k=>word(c[k])).filter(Boolean).join(' '):word(t);let brand=word(c.brand1||c.brand||'');out=/BRAND/.test(out)?out.replace('BRAND',brand):brand&&!out.includes(brand)?brand+' '+out:out;return out.trim()}
const part=k=>{const p=car.parts[k]||COMMON[k];if(p&&p.n&&typeof p.n==='object')p.n=phrase(p.n);return p};
const types=p=>[].concat(p.t);
function flatten(pc){const o={...(pc.parts||{})};(function walk(n){if(!n||!n.children)return;for(const[id,c]of Object.entries(n.children)){o[c.path||id]=c.chosenPartName||'';walk(c)}})(pc.partsTree);return o}
function start(name){V3.paints=null;const c=car.configs[name];const pc=c?c.pc:{};base={name,pc,parts:flatten(pc),vars:pc.vars||{},img:c&&c.img};picked={};vars={};render()}

function resolve(){chosen={};slots=[];allVars={};const names=[...new Set([car.main,...Object.keys(car.parts),...car.common])].filter(part);
 const by={};for(const k of names)for(const t of types(part(k)))(by[t]||=[]).push(k);
 (function walk(k,path,depth,seen){const p=part(k);if(!p)return;for(const v of p.v||[])allVars[v[0]]=v;
  for(const[id,allow,deny,def]of[...(p.s||[])].map(s=>[s[0],s[1],s[2],s[3],s[4]])){
   const label=(p.s.find(s=>s[0]===id)||[])[4]||id, full=path+id+'/';
   const opts=[...new Set(allow.flatMap(t=>by[t]||[]))].filter(o=>!types(part(o)).some(t=>deny.includes(t)));
   let was=base.parts[full]??base.parts[id]??def??'';if(was&&!opts.includes(was))was=opts.includes(def)?def:'';
   let now=picked[full]??was;if(now&&!opts.includes(now))now=was;
   slots.push({id,full,label,opts,now,was,depth});
   if(now){chosen[full]=now;if(!seen.has(now)&&depth<14)walk(now,full,depth+1,new Set([...seen,now]))}}})(car.main,'/',0,new Set([car.main]))}

const num=x=>{const n=Number(x);return x!==''&&x!=null&&isFinite(n)?n:null};
function val(n){const v=allVars[n];return num(vars[n])??num(base.vars[n])??(v?num(v[4]):null)}
function shown(v,x){const[,, ,,, min,max,,,a,b]=v;return num(a)!=null&&num(b)!=null&&num(max)!==num(min)?+a+(x-min)/(max-min)*(b-a):x}
const fmt=x=>x==null?'?':(Math.abs(x)>=100?x.toFixed(0):+x.toFixed(2)+'');

const label=v=>([v[7],v[8]].find(t=>typeof t==='string'&&/[a-z]{2}/i.test(t))||v[0].replace(/^\$/,'').replace(/_/g,' '))+(/_F[LR]?$/.test(v[0])?' (front)':/_R[LR]?$/.test(v[0])?' (rear)':'');
function changes(){const out=[];for(const s of slots)if(s.now!==s.was)out.push(s.label+': '+(part(s.was)?.n||'(empty)')+' → '+(part(s.now)?.n||'(empty)'));
 for(const n in vars){const v=allVars[n];if(v)out.push(label(v)+': '+fmt(shown(v,num(base.vars[n])??num(v[4])))+' → '+fmt(shown(v,vars[n]))+' '+(v[2]||''))}return out}

function find(word,end){const n=Object.keys(allVars).find(k=>new RegExp(word,'i').test(k)&&new RegExp('_?'+end+'[LR]?$').test(k));return n&&val(n)!=null?shown(allVars[n],val(n)):null}
const res=x=>typeof x==='string'?(x[0]==='$'&&x[1]!=='='?val(x):num(x)):num(x);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function interp(t,x){if(!t.length)return 0;if(x<=t[0][0])return t[0][1];for(let i=1;i<t.length;i++)if(x<=t[i][0]){const[a,b]=[t[i-1],t[i]];return a[1]+(b[1]-a[1])*(x-a[0])/((b[0]-a[0])||1)}return t[t.length-1][1]}
const findVar=re=>{const n=Object.keys(allVars).find(k=>re.test(k));return n&&val(n)!=null?n:null};
const delta=n=>{if(!n)return 0;const d=num(allVars[n][4]);return d==null?0:val(n)-d};
let nitrous=true;
function model(){
 const on=Object.entries(chosen).map(([path,k])=>({path,k,p:part(k),slot:path.split('/').slice(-2)[0]})).filter(x=>x.p);
 const last=key=>on.filter(x=>x.p[key]).pop();
 const merged=key=>Object.assign({},...on.map(x=>x.p[key]).filter(Boolean));
 const M={on,notes:[]};
 // wheels and tyres
 const wheels=[];for(const x of on)for(const w of x.p.wr||[])wheels.push(w);
 const ys={};for(const x of on)for(const[n,y]of Object.entries(x.p.ny||{}))if(y)ys[n]=y;
 const end={F:{},R:{}};
 for(const x of on){const t=x.p.tire;if(!t)continue;const names=(x.p.wr||[]).map(w=>w[0]);
  const e=names.length?names.map(n=>n[0]):/_F(_|$)/.test(x.k)||/_F$/.test(x.slot)?['F']:/_R(_|$)/.test(x.k)||/_R$/.test(x.slot)?['R']:['F','R'];
  for(const k of e)if(end[k])Object.assign(end[k],t)}
 for(const e of['F','R']){const t=end[e],o=end[e==='F'?'R':'F'];t.r??=o.r??0.33;t.w??=o.w??0.23;t.mu??=o.mu??1}
 M.tire=end;
 // weight and balance
 let m=0,my=0;for(const x of on)if(x.p.m){m+=x.p.m[0];my+=x.p.m[1]}
 const axle={F:[],R:[]};let wheelMass=0;const seen=new Set();
 const hub=p=>{const h=Object.entries(ys).filter(([n])=>n.startsWith(p)&&/^.h\d/.test(n)).map(x=>x[1]);const w=h.length?h:Object.entries(ys).filter(([n])=>n.startsWith(p)&&/^.w\d/.test(n)).map(x=>x[1]);return w.length?w.reduce((a,b)=>a+b,0)/w.length:null};
 const at={F:hub('f'),R:hub('r')};
 for(const[n,node,wm]of wheels){if(seen.has(n))continue;seen.add(n);wheelMass+=wm;const e=n[0],pos=ys[node]??at[e];if(axle[e]&&pos!=null){axle[e].push(at[e]??pos);my+=wm*(at[e]??pos);m+=wm}}
 const fuelVar=findVar(/^\$fuel$/i),fuel=fuelVar?Math.max(0,val(fuelVar))*0.75:0;
 M.mass=m>300?m+fuel:null;
 const avg=a=>a.reduce((x,y)=>x+y,0)/a.length;
 M.front=null;if(M.mass&&axle.F.length&&axle.R.length){const f=(avg(axle.R)-my/m)/(avg(axle.R)-avg(axle.F));if(f>0.25&&f<0.75)M.front=f}
 // drivetrain
 const dev={};for(const x of on)for(const[n,input,w]of x.p.pt||[])dev[n]={input,w};
 const powered=n=>{for(let i=0;i<20&&dev[n];i++){n=dev[n].input;if(/^mainEngine|Motor/i.test(n))return true}return false};
 const driven=new Set(Object.keys(dev).filter(n=>dev[n].w&&powered(n)).map(n=>dev[n].w[0]));
 M.drive=driven.size===2?'AWD':driven.has('F')?'FWD':driven.has('R')?'RWD':null;
 // engine and boost
 const eng=last('tq');M.eng=eng;
 if(eng){const tq=eng.p.tq,red=val('$revLimiterRPM')||Math.max(...tq.filter(p=>p[1]>0).map(p=>p[0]));M.red=red;
  const tb=last('tb')?merged('tb'):null,sc=last('sc')?merged('sc'):null,nos=merged('nos');
  const wg=tb?(res(tb.ws)??Math.max(0,...(tb.p||[]).map(p=>p[1]))):0;
  const add=on.flatMap(x=>x.p.tadd||[]),mul=on.flatMap(x=>x.p.tmul||[]);
  const nosHp=res(nos.addedPower)||0,cut=res(nos.cutInRPM)||3000;
  M.curve=[];M.base=[];M.boost=0;M.nos=nosHp;
  for(let rpm=500;rpm<=red;rpm+=100){let t=interp(tq,rpm);for(const a of add)t+=interp(a,rpm);for(const u of mul)t*=interp(u,rpm)||1;
   M.base.push([rpm,Math.max(0,t)]);
   let psi=0,k=1;
   if(tb){const eff=tb.e?.length?interp(tb.e.map(r=>[r[0],r[1]]),rpm):0.8,ex=tb.e?.length&&tb.e[0].length>2?interp(tb.e.map(r=>[r[0],r[2]]),rpm):clamp((rpm-1500)/2500,0,1);
    const p=Math.max(0,wg)*clamp(ex*1.2,0,1);psi+=p;k*=1+p/14.7*eff}
   if(sc){const p=(res(sc.pressurePSIPer1kRPM)||0)*rpm/1000;psi+=p;k*=(1+p/14.7*0.8)*(1-(res(sc.crankLossPer1kRPM)||0)*rpm/1000)}
   t=Math.max(0,t*k);if(nitrous&&nosHp&&rpm>=cut)t+=nosHp*7127/rpm;
   M.boost=Math.max(M.boost,psi);M.curve.push([rpm,t])}
  M.hp=Math.max(...M.curve.map(p=>p[1]*p[0]/7127));M.nm=Math.max(...M.curve.map(p=>p[1]))}
 // gearing
 const gb=last('gr'),fds=on.flatMap(x=>Object.entries(x.p.fd||{}));
 const ratio=Object.fromEntries(fds),wheel=Object.keys(dev).filter(n=>dev[n].w&&powered(n)).sort((a,b)=>(dev[b].w[0]==='R')-(dev[a].w[0]==='R'))[0];
 let fd=1,found=false;for(let n=wheel,i=0;n&&dev[n]&&i<20;n=dev[n].input,i++){const r=res(ratio[n]);if(r){fd*=r;if(r!==1)found=true}}
 M.fd=found?fd:null;M.gears=gb?[].concat(gb.p.gr).map(res).filter(r=>r>0):[];
 M.grip=(end.F.mu+end.R.mu)/2*(1+0.6*((end.F.w+end.R.w)/2-0.23));
 // acceleration run
 M.t60=M.top=null;
 if(M.mass&&M.curve?.length&&M.gears.length&&M.fd){const front=M.front??0.52,share=M.drive==='AWD'?1:M.drive==='FWD'?front-0.08:1-front+0.1;
  const r=(M.drive==='FWD'?end.F:end.R).r,hi=M.curve[M.curve.length-1][0];
  let v=0,g=0,wait=0;const dt=0.02;
  const force=(i,v)=>{let rpm=v/r*M.gears[i]*M.fd*9.549;if(rpm>hi)return 0;rpm=Math.max(rpm,Math.min(3500,hi*0.6));return interp(M.curve,rpm)*M.gears[i]*M.fd*0.87/r};
  for(let t=0;t<120;t+=dt){if(g<M.gears.length-1&&force(g+1,v)>force(g,v)){g++;wait=0.15}
   let F=wait>0?0:Math.min(force(g,v),M.grip*1.05*share*M.mass*9.81);wait-=dt;
   const before=v;v=Math.max(0,v+(F-0.43*v*v-0.015*M.mass*9.81)/(M.mass*1.06)*dt);
   if(M.t60==null&&v>=26.82)M.t60=t;
   M.top=Math.max(M.top||0,v);if(t>10&&wait<=0&&Math.abs(v-before)<0.001)break}
  M.top*=2.23694}
 // handling tendency: positive leans to understeer
 const stiff=e=>['spring','arb_spring','arb'].reduce((a,n)=>{const k=findVar(new RegExp('^\\$'+n+'_'+e+'$','i'));return a+(k?Math.abs(val(k)):0)},0);
 const sf=stiff('F'),sr=stiff('R'),front=M.front??0.52;
 M.springs=sf>0&&sr>0;
 M.balance=clamp((front-0.5)*2.5+(M.springs?(sf/(sf+sr)-front)*2:0)+(end.R.w-end.F.w)*3,-1,1);
 // ride height from any height sliders (metres)
 M.drop={F:0,R:0};M.hasHeight=false;
 for(const e of['F','R']){const k=findVar(new RegExp('(ride_?height|spring_?height|springheight|height)\\w*_'+e+'$','i'));if(k){M.hasHeight=true;M.drop[e]=delta(k)}}
 const has=re=>on.find(x=>re.test(x.slot)&&!/sound|design|light|decal|skin|delete|none/i.test(x.slot+x.k));
 const changed=x=>x&&slots.some(z=>z.full===x.path&&z.now!==z.was);
 M.aero={wing:has(/spoiler|wing$|_wing_|gtwing/i),splitter:has(/splitter|frontlip|_lip_F/i),skirt:has(/skirt/i),diffuser:has(/diffuser/i),hood:has(/(^|_)hood($|_)/i)};
 M.changed=Object.fromEntries(Object.entries(M.aero).map(([k,x])=>[k,!!changed(x)]));
 M.changed.wheels=slots.some(z=>z.now!==z.was&&/wheel|tire|hub/i.test(z.id));
 M.changed.body=slots.some(z=>z.now!==z.was&&/bumper|fender|body|trunk|roof/i.test(z.id));
 return M}

function buildConfig(){const parts={...base.parts};
 for(const sl of slots){if(picked[sl.full]===undefined||sl.now===sl.was)continue;
  const dup=slots.filter(x=>x.id===sl.id).length>1;
  if(sl.full in parts)parts[sl.full]=sl.now;else if(dup)parts[sl.full]=sl.now;else parts[sl.id]=sl.now}
 const pc={...base.pc,format:2,model:car.model,mainPartName:car.main,parts,vars:{...base.vars,...vars}};delete pc.partsTree;if(V3.paints)pc.paints=V3.paints;delete pc.Configuration;
 delete pc.hbtServer;if(typeof profileName==='function'&&profileName())pc.hbtServer=profileName().name;return pc}

const idb=(mode,fn)=>new Promise((ok,no)=>{const r=indexedDB.open('beamtuner',1);r.onupgradeneeded=()=>r.result.createObjectStore('k');r.onerror=()=>no(r.error);r.onsuccess=()=>{const q=fn(r.result.transaction('k',mode).objectStore('k'));q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)}});
let dir;
async function folder(){if(!dir)try{dir=await idb('readonly',s=>s.get('dir'))}catch{}
 if(dir&&await dir.requestPermission({mode:'readwrite'})==='granted')return dir;
 alert('Next, pick your BeamNG "vehicles" folder.');
 const d=await showDirectoryPicker({id:'vehicles',mode:'readwrite'});if(d.name!=='vehicles')throw Error('Pick the folder named "vehicles".');
 dir=d;try{await idb('readwrite',s=>s.put(d,'dir'))}catch{}return d}
async function write(d,name,data){const w=await(await d.getFileHandle(name,{create:true})).createWritable();await w.write(data);await w.close()}
async function saveApp(msg,name,json){const img=base.img||car.info.img;let r=await api().export(car.model,name,json,img,false);
 if(r.exists){if(!confirm('"'+r.name+'" already exists for this car. Replace it?'))return;r=await api().export(car.model,name,json,img,true)}
 if(r.error){msg.textContent='Could not save: '+r.error;return}
 car.configs[r.name]={pc:JSON.parse(json),img,from:'Yours'};msg.textContent='Saved to '+r.path}
async function save(){const msg=$('#msg'),name=$('#name').value.trim().replace(/[\\/:*?"<>|]/g,'').replace(/\.+$/,'');
 if(!name){msg.textContent='Type a config name first.';return}
 const json=JSON.stringify(buildConfig(),null,2);
 if(api())return saveApp(msg,name,json);
 if(!window.showDirectoryPicker){const a=el('a',{href:URL.createObjectURL(new Blob([json])),download:name+'.pc'});a.click();msg.textContent='Downloaded. Move it into your BeamNG vehicles folder, under '+car.model;return}
 try{const d=await(await folder()).getDirectoryHandle(car.model,{create:true});
  let exists=true;try{await d.getFileHandle(name+'.pc')}catch{exists=false}
  if(exists&&!confirm('"'+name+'" already exists for this car. Replace it?'))return;
  await write(d,name+'.pc',json);
  const img=base.img||car.info.img;if(img&&!exists)try{let has=true;try{await d.getFileHandle(name+'.jpg')}catch{has=false}if(!has)await write(d,name+'.jpg',await(await fetch(img)).blob())}catch{}
  msg.textContent='Saved. It is in the vehicle selector under '+car.info.name+'.'}
 catch(e){msg.textContent=e.name==='AbortError'?'Export cancelled.':'Could not save: '+e.message}}
