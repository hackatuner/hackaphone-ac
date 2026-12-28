// ---- the screen: roster, tuning, part browser, showroom, pedals --------------
const V3={paints:null,hot:null,sig:'',data:null};
const clampTo=(x,a,b)=>Math.max(a,Math.min(b,x));
const svgIcon=d=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const CATS=[
 ['all','All parts','<rect x="4" y="4" width="7" height="7"/><rect x="13" y="4" width="7" height="7"/><rect x="4" y="13" width="7" height="7"/><rect x="13" y="13" width="7" height="7"/>',null],
 ['induction','Forced induction','<circle cx="11" cy="12" r="7"/><circle cx="11" cy="12" r="2"/><path d="M11 5c3 2 3 5 0 5M18 12h3V6h-7M6 17c1-4 3-5 4-4"/>',/turbo|supercharg|intercool|charge|wastegate|blow|boost|n2o|nitrous|nos/i],
 ['brakes','Brakes','<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M18 6a8 8 0 0 1 0 12l-3-3a4 4 0 0 0 0-6z" fill="currentColor"/>',/brake|caliper|abs|handbrake/i],
 ['wheels','Wheels & tires','<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M12 7v10M7 12h10M8.5 8.5l7 7M15.5 8.5l-7 7"/>',/wheel(?!.*steer)|tire|tyre|hubcap|rim|spacer|lugnut/i],
 ['drivetrain','Drivetrain','<circle cx="12" cy="12" r="3.5"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',/transmission|gearbox|diff|clutch|flywheel|drive ?shaft|driveshaft|transfer|final|halfshaft|torque ?converter/i],
 ['suspension','Suspension','<path d="M12 2v3M8 5h8l-8 3 8 3-8 3 8 3H8M12 17v5"/>',/susp|spring|coilover|strut|shock|damper|sway|arb|arm|subframe|steering|tie ?rod|hub|strutbar|brace/i],
 ['engine','Engine','<path d="M6 8h10l3 3h2v6h-3l-2 2H8l-2-3H3v-6h3zM9 5h6M12 5v3"/>',/engine|exhaust|intake|header|manifold|cam|ecu|radiator|oil|fuel|muffler|downpipe|internals|block|head(?!light)|radtube|limiter/i],
 ['aero','Aero & exterior','<path d="M3 15c4-7 14-8 18-3M3 18h18M17 9l3-3M5 6h8"/>',/bumper|spoiler|wing|splitter|lip|skirt|diffuser|hood|fender|door|trunk|roof|mirror|body|grille|light|glass|windshield|plate|paint|livery|skin|decal|kit|vent|scoop|quarter/i],
 ['other','Interior & other','<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><path d="M4 11h6M14 11h6M12 14v6"/>',null]];
const catOf=s=>{const t=s.id+' '+s.label;if(/steering ?wheel|steer_?wheel|_steer($| )|shifter|needle|seat|dash/i.test(t))return'other';return(CATS.find(c=>c[3]&&c[3].test(t))||CATS.at(-1))[0]};
const icon=k=>{const e=el('i',{class:'ico'});e.innerHTML=svgIcon(CATS.find(c=>c[0]===k)[2]);return e};
const partName=k=>String(part(k)?.n||k||'(empty)');

// ---- roster -----------------------------------------------------------------
function list(){const q=$('#q').value.toLowerCase(),l=$('#list');
 const f=INDEX.cars.filter(c=>(c.name+' '+c.model+' '+c.mods.join(' ')).toLowerCase().includes(q)).sort((a,b)=>a.base-b.base||a.name.localeCompare(b.name));
 $('#count').textContent=f.length+' cars';const y=l.scrollTop;
 l.replaceChildren(...f.map(c=>el('button',{class:'car'+(car&&car.model===c.model?' on':''),onclick:()=>load(c)},c.img?el('img',{src:c.img,loading:'lazy'}):el('div',{class:'noimg'}),el('b',{},c.name),brandBadge(c),el('small',{},(c.base?'Base + mod parts':'Mod car')+' · '+c.n+' configs'))));l.scrollTop=y}

// ---- precision slider -------------------------------------------------------
const baseVal=n=>num(base.vars[n])??num(allVars[n]?.[4]);
const raw=(v,d)=>{const[,,,,,min,max,,,a,b]=v;return num(a)!=null&&num(b)!=null&&+a!==+b?+min+(d-a)/(b-a)*(max-min):d};
function slider(v){const n=v[0],lo=Math.min(v[5],v[6]),hi=Math.max(v[5],v[6]),step=(hi-lo)/200||1,pct=x=>(x-lo)/((hi-lo)||1)*100;
 const range=el('input',{type:'range',min:lo,max:hi,step:'any'}),out=el('button',{class:'val',title:'Double-click to type a value'}),track=el('div',{class:'track'},el('div',{class:'fill'}),el('div',{class:'ticks'}),el('div',{class:'stock',title:'Where this config started',style:`left:${clampTo(pct(baseVal(n)??lo),0,100)}%`}),el('div',{class:'knob'}),range);
 const row=el('div',{class:'tune'});
 const paint=()=>{const x=val(n);range.value=x;track.style.setProperty('--p',clampTo(pct(x),0,100)+'%');out.textContent=fmt(shown(v,x))+' '+(v[2]||'');row.classList.toggle('chg',vars[n]!==undefined&&Math.abs(x-(baseVal(n)??x))>step/4)};
 const set=x=>{vars[n]=+clampTo(x,lo,hi).toFixed(6);paint();live()};
 range.oninput=()=>{const x=+range.value;set(Math.round((x-lo)/step)*step+lo)};
 const type=()=>{const i=el('input',{class:'val',type:'number',step:'any',value:+shown(v,val(n)).toFixed(3)});let done=false;
  const end=ok=>{if(done)return;done=true;if(ok&&num(i.value)!=null)set(raw(v,+i.value));i.replaceWith(out)};
  i.onkeydown=e=>{if(e.key==='Enter')end(true);if(e.key==='Escape')end(false)};i.onblur=()=>end(true);out.replaceWith(i);i.focus();i.select()};
 out.ondblclick=type;range.ondblclick=type;
 row.append(el('span',{class:'lab',title:n},label(v)),el('button',{class:'step',onclick:()=>set(val(n)-step)},'−'),track,el('button',{class:'step',onclick:()=>set(val(n)+step)},'+'),out);paint();return row}

// ---- centre column ----------------------------------------------------------
let cat='all',partQuery='';
const changedCount=()=>changes().length;
function swatches(){return el('div',{class:'swatches'},el('span',{class:'lab'},'Body paint'),...['#c3c7cc','#0e0f12','#f4f4f2','#b0121c','#0b3d91','#0f7b4f','#ffb000','#ff5a1f','#6d28d9','#5b6470'].map(c=>el('button',{class:'sw',style:'background:'+c,title:c,onclick:()=>setPaint(c)})),el('input',{type:'color',id:'paint',value:paintHex(),oninput:e=>setPaint(e.target.value),title:'Any colour'}))}
const paints=()=>V3.paints||base?.pc?.paints||[];
function paintHex(){const c=paints()[0]?.baseColor;return c?'#'+c.slice(0,3).map(x=>Math.round(clampTo(x,0,1)*255).toString(16).padStart(2,'0')).join(''):'#b0121c'}
function setPaint(hex){const c=[1,3,5].map(i=>parseInt(hex.substr(i,2),16)/255),old=paints(),fresh={roughness:.15,metallic:.55,clearcoat:1,clearcoatRoughness:.04};
 V3.paints=[{...(old[0]||fresh),baseColor:[...c,1]},old[1]||old[0]||{...fresh,baseColor:[...c,1]},old[2]||old[0]||{...fresh,baseColor:[...c,1]}];
 show?.setPaint(hex);const p=$('#paint');if(p)p.value=hex}

function configMenu(){const names=Object.entries(car.configs),menu=el('div',{class:'menu',hidden:''},...(base.name?[]:[el('button',{onclick:()=>start('')},'Stock parts')]),...names.map(([n,c])=>el('button',{class:n===base.name?'on':'',onclick:()=>start(n)},el('b',{},n),el('small',{},c.from))));
 return el('div',{class:'pick'},el('button',{class:'pickbtn',onclick:e=>{e.stopPropagation();menu.hidden=!menu.hidden}},el('small',{},'Start from'),el('b',{},base.name||'Stock parts')),menu)}
document.addEventListener('click',e=>{if(!e.target.closest('.menu'))document.querySelectorAll('.menu').forEach(m=>m.hidden=true)});

function render(){resolve();
 const i=car.info,m=$('main'),y=m.scrollTop,body=el('div',{class:'body'});
 const keep=$('#name')?.dataset.car===car.model?$('#name').value:'';
 const name=el('input',{id:'name',placeholder:'New config name',value:keep});name.dataset.car=car.model;
 const tabs=[['tune','Tune'],['parts','Parts'],['data','Telemetry'],['changes','Changes']].map(([t,l])=>el('button',{class:tab===t?'on':'',onclick:()=>{tab=t;render()}},l,t==='changes'&&changedCount()?el('em',{},String(changedCount())):null));
 m.replaceChildren(el('div',{class:'topbar'},el('div',{class:'title'},el('h2',{},i.name),el('small',{},i.mods.join(', '))),
   el('div',{class:'bar'},configMenu(),name,el('button',{class:'go',onclick:save},'Export to BeamNG')),el('div',{id:'msg'}),compatBadge(),
   el('div',{id:'stats'}),el('div',{class:'tabs'},...tabs)),assistant(),body);
 if(tab==='tune'){body.append(el('div',{class:'card'},swatches()));const g={};
  for(const v of Object.values(allVars)){if(v[1]!=='range'||num(v[5])==null||num(v[6])==null||val(v[0])==null)continue;(g[v[3]||'Other']||=[]).push(v)}
  for(const[c,vs]of Object.entries(g).sort())body.append(el('div',{class:'card'},el('h3',{},c),...vs.map(slider)));
  if(!Object.keys(g).length)body.append(el('p',{class:'dim'},'These parts have no tuning sliders. Fit adjustable suspension, differential or gearbox parts to get some.'))}
 else if(tab==='parts')partsTab(body);
 else if(tab==='data')dataTab(body);
 else{const c=changes();body.append(el('div',{class:'card'},el('h3',{},'Changes from '+(base.name||'stock')),...(c.length?c.map(t=>el('p',{},t)):[el('p',{class:'dim'},'No changes yet.')])))}
 m.scrollTop=y;refresh();show3d()}

function partsTab(body){const grid=el('div',{class:'slots'});
 const fill=()=>{const q=partQuery.toLowerCase();const shownSlots=slots.filter(s=>s.opts.length&&(cat==='all'||catOf(s)===cat)&&(!q||(s.label+' '+partName(s.now)).toLowerCase().includes(q)));
  grid.replaceChildren(...shownSlots.map(s=>el('button',{class:'slot'+(s.now!==s.was?' chg':''),onclick:()=>gallery(s),onmouseenter:()=>{V3.hot=s.now;mark()},onmouseleave:()=>{V3.hot=null;mark()}},icon(catOf(s)),el('span',{},el('small',{},String(s.label)),el('b',{},s.now?partName(s.now):'(empty)')),s.now!==s.was?el('em',{},'Modified'):el('u',{},String(s.opts.length)))));
  if(!shownSlots.length)grid.append(el('p',{class:'dim'},'Nothing matches.'))};
 const chips=CATS.map(([k,l])=>{const list_=slots.filter(s=>s.opts.length&&(k==='all'||catOf(s)===k)),n=list_.filter(s=>s.now!==s.was).length;if(!list_.length)return null;
  return el('button',{class:'chip'+(cat===k?' on':''),onclick:()=>{cat=k;render()}},icon(k),l,n?el('em',{},String(n)):null)});
 body.append(el('input',{class:'search',placeholder:'Search parts…',value:partQuery,oninput:e=>{partQuery=e.target.value;fill()}}),el('div',{class:'chips'},...chips.filter(Boolean)),grid);fill()}

const thumbs=new Map();
$('#gal').addEventListener('close',()=>{V3.gallery=null;show?.dropThumbs()});
async function partPicture(name){const key=car.model+'|'+name;if(thumbs.has(key))return thumbs.get(key);let url=null;const model_=car.model;
 const data=await fetch3d(car.model,car.info.mods,[['/',name]]);if(model_!==car.model)return null;
 if(data&&!data.error&&data.instances.length&&show){const seen=new Set();url=show.picture(model_,{...data,instances:data.instances.filter(i=>!seen.has(i[1])&&seen.add(i[1]))})}
 if(data&&!data.error){thumbs.set(key,url);if(thumbs.size>150)thumbs.delete(thumbs.keys().next().value)}return url}
async function gallery(slot){const dlg=$('#gal'),grid=$('#galgrid'),find_=$('#galq'),token=V3.gallery={};$('#galtitle').textContent=slot.label;find_.value='';
 const choose=o=>{picked[slot.full]=o;dlg.close();render()};
 const cards=['',...slot.opts].map(o=>{const pic=el('div',{class:'pic'},o?'…':'∅'),name=o?partName(o):'(empty)';return{o,name,pic,card:el('button',{class:'tile'+(o===slot.now?' on':''),onclick:()=>choose(o)},pic,el('span',{},name),o===slot.was?el('em',{},'Original'):null)}});
 cards.sort((a,b)=>(a.o===''?-1:b.o===''?1:a.name.localeCompare(b.name)));
 grid.replaceChildren(...cards.map(c=>c.card));find_.oninput=()=>{const q=find_.value.toLowerCase();for(const c of cards)c.card.hidden=!c.name.toLowerCase().includes(q)};dlg.showModal();
 // Only the cards on screen are drawn; the ones scrolled to most recently go first.
 const queue=[];let busy=false;
 const work=async()=>{if(busy)return;busy=true;while(queue.length&&dlg.open&&V3.gallery===token){const c=queue.pop(),url=await partPicture(c.o);c.pic.replaceChildren(url?el('img',{src:url}):el('small',{},'no picture'))}busy=false};
 const seen=new IntersectionObserver(found=>{for(const f of found.reverse())if(f.isIntersecting){seen.unobserve(f.target);const c=cards.find(c=>c.card===f.target);if(c.o)queue.push(c)}work()});
 cards.forEach(c=>seen.observe(c.card))}

// ---- numbers ----------------------------------------------------------------
let M=null;
function statsBar(){const box=$('#stats');if(!box)return;const s=(l,v)=>el('div',{class:'stat'},el('small',{},l),el('b',{},v));
 box.replaceChildren(s('Power',M.hp?Math.round(M.hp)+' hp':'–'),s('Torque',M.nm?Math.round(M.nm)+' Nm':'–'),s('Weight',M.mass?Math.round(M.mass*2.2046)+' lb':'–'),s('Front / rear',M.front!=null?Math.round(M.front*100)+' / '+Math.round(100-M.front*100):'–'),s('0–60',M.t60!=null?M.t60.toFixed(1)+' s':'–'),s('Top speed',M.top?Math.round(M.top)+' mph':'–'),s('Drive',M.drive||'–'))}
const CSSW=c=>{const r=devicePixelRatio||1,w=c.clientWidth,h=c.clientHeight;if(c.width!==Math.round(w*r)||c.height!==Math.round(h*r)){c.width=Math.round(w*r);c.height=Math.round(h*r)}const g=c.getContext('2d');g.setTransform(r,0,0,r,0,0);g.clearRect(0,0,w,h);return[g,w,h]};
function graph(canvas,lines,xmax,xl){if(!xmax)return;const[g,w,h]=CSSW(canvas);if(!w)return;const ymax=Math.max(1,...lines.flatMap(l=>l.p.map(p=>p[1])))*1.08,X=x=>38+x/xmax*(w-48),Y=y=>h-18-y/ymax*(h-34);
 g.font='10px "JetBrains Mono",monospace';g.lineWidth=1;g.strokeStyle='#ffffff12';g.fillStyle='#8b93a3';
 for(let i=0;i<=4;i++){g.beginPath();g.moveTo(38,Y(ymax*i/4));g.lineTo(w-10,Y(ymax*i/4));g.stroke();g.fillText(Math.round(ymax*i/4),4,Y(ymax*i/4)+3);g.fillText(Math.round(xmax*i/4),X(xmax*i/4)-(i===4?24:8),h-5)}
 lines.forEach((l,i)=>{g.strokeStyle=l.c;g.lineWidth=2.2;g.beginPath();l.p.forEach((p,k)=>k?g.lineTo(X(p[0]),Y(p[1])):g.moveTo(X(p[0]),Y(p[1])));g.stroke();if(l.n){g.fillStyle=l.c;g.fillText(l.n,46+i*96,11)}});
 g.fillStyle='#8b93a3';g.fillText(xl,w-40,11)}
function dyno(){const c=$('#dyno');if(!M?.curve){CSSW(c);return}const hp=x=>x.map(p=>[p[0],p[1]*p[0]/7127]),live_=T.mode==='pull'&&T.trace,torque=live_?T.trace:M.curve;
 graph(c,[{n:'TORQUE Nm',c:'#ff7a1a',p:torque},{n:'POWER hp',c:'#ff2d55',p:hp(torque)},...(live_?[]:[{n:'hp no boost',c:'#5a6272',p:hp(M.base)}])],M.curve.at(-1)?.[0]||M.red,'rpm')}
function dataTab(body){const fitted=Object.entries(M?.aero||model().aero).filter(([,x])=>x).map(([,x])=>partName(x.k));
 const m=model();
 body.append(el('div',{class:'card'},el('h3',{},'Handling balance (estimate)'),el('div',{class:'gauge'},el('i',{style:`left:${clampTo(.5+m.balance/2,0,1)*100}%`})),el('div',{class:'ends'},el('small',{},'Oversteer'),el('small',{},'Understeer')),el('small',{},(m.springs?'From weight, spring and sway bar rates, and tire widths.':'From weight and tire widths only; this setup has no front and rear spring sliders.')+' Downforce is not modelled.'),el('p',{},el('small',{},'Tire grip '+m.grip.toFixed(2)+' · tires '+Math.round(m.tire.F.w*1000)+' / '+Math.round(m.tire.R.w*1000)+' mm')),el('p',{},el('small',{},'Aero parts: '+(fitted.join(', ')||'none found')))));
 if(m.gears.length&&m.fd&&m.red){const spd=r=>m.red/(r*m.fd)*2*Math.PI*m.tire.R.r*60/1609.34,cols=['#ff7a1a','#ff2d55','#ffc400','#38d9a9','#4dabf7','#b197fc','#e599f7','#a9e34b'],cv=el('canvas',{class:'gears'});
  body.append(el('div',{class:'card'},el('h3',{},'Speed in each gear'),cv,el('small',{},m.gears.map((r,i)=>(i+1)+': '+Math.round(spd(r))).join('  ·  ')+' mph · final drive '+fmt(m.fd))));
  requestAnimationFrame(()=>graph(cv,m.gears.map((r,i)=>({c:cols[i%8],p:[[0,0],[spd(r),m.red]]})),Math.max(...m.gears.map(spd)),'mph'))}
 if(m.nos)body.append(el('label',{class:'card check'},el('input',{type:'checkbox',checked:nitrous&&'checked',onchange:e=>{nitrous=e.target.checked;refresh()}}),` Include nitrous (+${Math.round(m.nos)} hp)`))}

// ---- live stance from the sliders -------------------------------------------
function stance(){const out={F:{},R:{}},names=Object.keys(allVars);
 const pick=(re,e)=>names.find(n=>re.test(n)&&new RegExp('_'+e+'[LR]?$').test(n)&&val(n)!=null);
 const degrees=(n,scale,limit)=>{if(!n)return 0;const v=allVars[n],x=val(n);if(num(v[9])!=null&&num(v[10])!=null&&Math.max(Math.abs(v[9]),Math.abs(v[10]))<=25)return clampTo(shown(v,x),-limit,limit);if(x>.7&&x<1.3)return clampTo((x-1)*scale,-limit,limit);return clampTo(x,-limit,limit)};
 const moved=n=>{if(!n)return 0;let d=val(n)-(num(allVars[n][4])??val(n));const span=Math.abs(allVars[n][6]-allVars[n][5]);return span>2?d/1000:d};
 for(const e of['F','R']){out[e].camber=degrees(pick(/camber/i,e),150,14);out[e].toe=degrees(pick(/toe/i,e),60,8);
  const h=pick(/ride_?height|spring_?height|height/i,e);out[e].drop=h?clampTo(moved(h),-.16,.16):0;
  const o=pick(/track_?offset|trackoffset|track_?width|wheel_?offset|spacer/i,e);
  // the wheels are loaded at the config's own track, so only your change is applied here
  out[e].offset=o?clampTo((val(o)-(baseVal(o)??val(o)))*(Math.abs(allVars[o][6]-allVars[o][5])>2?.001:1),-.2,.2):0;
  out[e].has={camber:!!pick(/camber/i,e),height:!!h,offset:!!o}}
 return out}
function stanceText(s){const f=(e,k,l,u,d)=>s[e].has[k]?l+' '+(s[e][k==='height'?'drop':k]*(u==='mm'?1000:1)).toFixed(d)+u:null;
 const t=[['F','Front'],['R','Rear']].map(([e,n])=>[f(e,'camber','camber','°',1),f(e,'height','height','mm',0),f(e,'offset','track','mm',0)].filter(Boolean)).map((x,i)=>x.length?(i?'Rear: ':'Front: ')+x.join(' · '):null).filter(Boolean);
 return t.join('   ')||'This setup has no camber, height or track sliders'}

let pending=false;
function live(){if(pending)return;pending=true;requestAnimationFrame(()=>{pending=false;refresh()})}
function refresh(){if(!car)return;M=model();statsBar();dyno();const s=stance();show?.setStance(s);$('#stance').textContent=stanceText(s);
 setup();show?.setPaint(paintHex(),paints()[0]);show?.setDrive(M.drive);mark();assistantFill();testPaint()}

// ---- showroom ---------------------------------------------------------------
let show=null;
try{show=new Showroom($('#stage'))}catch(e){$('#msg3d').textContent='3D is not available on this graphics driver: '+e.message}
// meshes arrive in pieces so that one huge message never has to sit in memory twice
async function fetch3d(model_,mods,tree,v={},have=null){if(!api()?.car3d)return window.test3d?window.test3d(model_,mods,tree,v):null;
 const r=await api().car3d(model_,mods,tree,v,have?Object.keys(have):[]);if(!r||r.error)return r;const meshes={};let left=r.names;
 // pieces the page already holds aren't sent again, so swapping one part is quick
 for(const n of r.kept||[])meshes[n]=have[n];
 while(left.length){const got=await api().meshes3d(r.ticket,left);Object.assign(meshes,got);const next=left.filter(n=>!(n in got));if(next.length===left.length)break;left=next}
 return{...r,meshes,instances:r.instances.filter(i=>meshes[i[1]])}}
// a car whose files hold no body gets its photo rather than a skeleton
function photoCard(info){const p=$('#photocard');p.hidden=!info;if(info)p.replaceChildren(info.img?el('img',{src:info.img}):null||el('span',{}),el('h2',{},info.name),el('small',{},'This mod’s files have no body the app can draw. Tuning, dyno and export still work.'))}
function kinds(){const map=new Map();for(const[path,name]of Object.entries(chosen)){const slot=path.split('/').slice(-2)[0];
  if(!/steer|spare|pedal/i.test(slot+name)&&/(tire|tyre|wheel|hub|brake|rim|caliper)/i.test(slot))map.set(name,'wheel')}return name=>map.get(name)}
function mark(){if(!show)return;const set=new Set(slots.filter(s=>s.now&&s.now!==s.was).map(s=>s.now));if(V3.hot)set.add(V3.hot);show.setHot(V3.glow===false?new Set(V3.hot?[V3.hot]:[]):set)}
let wait3d,held={model:null,meshes:{}};
function show3d(){const tree=[['/',car.main],...Object.entries(chosen)],values=Object.fromEntries(Object.keys(allVars).map(n=>[n,baseVal(n)]).filter(x=>x[1]!=null)),sig=car.model+JSON.stringify(tree)+base.name,msg3d=$('#msg3d');
 if(sig===V3.sig)return;V3.sig=sig;photoCard(null);Drag.exit();clearTimeout(wait3d);V3.limits=null;testReset();
 if(show&&show.model&&show.model!==car.model)show.disposeCar();
 wait3d=setTimeout(async()=>{if(!api()&&!window.test3d){msg3d.textContent='The 3D showroom works in the desktop app';return}
  if(held.model!==car.model)held={model:car.model,meshes:{}};
  msg3d.textContent=show?.model===car.model?'Fitting part…':'Loading 3D model… the first time can take a few minutes';
  const poll=setInterval(async()=>{const t=await api()?.status3d?.();if(t&&V3.sig===sig)msg3d.textContent=t},800);
  let data;try{data=await fetch3d(car.model,car.info.mods,tree,values,held.meshes)}catch(e){data={error:String(e)}}clearInterval(poll);
  if(V3.sig!==sig||!data||!show)return;if(data.error){msg3d.textContent='3D: '+data.error;return}
  V3.limits=data.limits||{};photoCard(data.body===false&&!data.fallback?car.info:null);if(held.model===car.model)Object.assign(held.meshes,data.meshes);show.setCar(car.model,data,kinds());
  msg3d.textContent=!data.instances.length?'This mod has no 3D model the app can read':data.fallback?'This setup lists no pieces the app can place, so the whole model is shown':data.missing?data.missing+' listed pieces have no model in the mod files':'';data=null;show.setStance(stance());show.setPaint(paintHex(),paints()[0]);refresh();
  },show?.model===car.model?60:250)}
for(const b of document.querySelectorAll('[data-view]'))b.onclick=()=>{show?.view(b.dataset.view);document.querySelectorAll('[data-view]').forEach(x=>x.classList.toggle('on',x===b))};
$('#spin').onclick=()=>{if(show){show.spin=!show.spin;show.tween=null}};
$('#glow').onclick=e=>{V3.glow=V3.glow===false;e.currentTarget.classList.toggle('on',V3.glow!==false);mark()};
$('#full').onclick=()=>$('#studio').classList.toggle('big');

// ---- engine, pedals and gauges ----------------------------------------------
const audio=new EngineAudio();
const rev={rpm:850,boost:0,gas:0,brake:0,keyGas:false,keyBrake:false,padGas:0,padBrake:0,two:false,auto:false,cut:0,last:0,prevGas:0,clock:0};
function engineKind(){const eng=M?.eng;const t=(car.info.name+' '+car.model+' '+(eng?eng.k+' '+partName(eng.k):'')).toLowerCase().replace(/_/g,' ');
 const own=eng?(eng.k+' '+partName(eng.k)).toLowerCase().replace(/_/g,' '):'';
 const find_=s=>/electric|e-?motor|kwh/.test(s)?'Electric':/v12/.test(s)?'V12':/v10/.test(s)?'V10':/rotary|13b|20b/.test(s)?'Rotary':/v8|s63|s68|n63|coyote|hemi|hellcat|demon|trackhawk|\bls[1-9x]?\b|voodoo|predator/.test(s)?'V8':/boxer 6|flat ?6/.test(s)?'Boxer 6':/boxer|flat ?4|ej2|fa20/.test(s)?'Boxer 4':/v6|vr38|s650 eco/.test(s)?'V6':/i6|inline.?6|straight.?6|b58|s55|s58|s54|n54|n55|2jz|rb2\d/.test(s)?'Inline 6':/i5|inline.?5/.test(s)?'Inline 5':/i3|inline.?3/.test(s)?'Inline 3':/i4|inline.?4|2\.0|k20|k24|4g63|sr20/.test(s)?'Inline 4':null;
 return find_(own)||find_(t)||(/\bm[234]\b|supra|e46|skyline/.test(t)?'Inline 6':/mustang|charger|challenger|camaro|corvette|m5\b|c63|gt40/.test(t)?'V8':'Inline 4')}
function setup(){const on=Object.entries(chosen).map(([path,k])=>({path,k}));
 const exhaust=on.filter(x=>/exhaust|muffler|downpipe|header/i.test(x.path.split('/').slice(-2)[0])).map(x=>x.k+' '+partName(x.k)).join(' ');
 audio.setup={turbo:!!M.on.find(x=>x.p.tb),sc:!!M.on.find(x=>x.p.sc),pops:/race|sport|straight|decat|catless|titanium|akra|perform|track|comp|drag|rally|stage|loud|delete/i.test(exhaust),boost:M.boost||0};
 const sel=$('#engine'),auto=engineKind();sel.options[0].textContent='Auto: '+auto;const kind=sel.value||auto;if(kind!==audio.kind)audio.setEngine(kind);
 $('#tags').replaceChildren(...[audio.setup.turbo&&'Turbo '+Math.round(M.boost)+' psi',audio.setup.sc&&'Supercharged',audio.setup.pops&&'Race exhaust',M.nos&&nitrous&&'Nitrous'].filter(Boolean).map(t=>el('em',{},t)))}
$('#engine').append(el('option',{value:''},'Auto'),...EngineAudio.kinds.map(k=>el('option',{value:k},k)));
$('#engine').onchange=()=>{if(M)setup()};
$('#tone').append(...EngineAudio.tones.map(([k,n])=>el('option',{value:k},n)));
$('#tone').onchange=e=>{wake();audio.setTone(e.target.value);e.target.blur()};
function setGarage(name){show?.setEnvironment(name);document.querySelectorAll('[data-env]').forEach(x=>x.classList.toggle('on',x.dataset.env===name));$('#studio').classList.toggle('bright',name==='studio');try{localStorage.setItem('garage',name)}catch{}}
for(const b of document.querySelectorAll('[data-env]'))b.onclick=()=>setGarage(b.dataset.env);
try{const g=localStorage.getItem('garage');if(g)setGarage(g)}catch{}
$('#pull').onclick=()=>testStart('pull');$('#endure').onclick=()=>testStart('endure');
if(show)show.lost=()=>{V3.sig='';if(car)render()};
$('#mute').onclick=e=>{audio.muted=!audio.muted;e.currentTarget.textContent=audio.muted?'Sound off':'Sound on';e.currentTarget.classList.toggle('on',!audio.muted)};
const audioNote=()=>{const n=$('#audionote'),on=audio.ctx?.state==='running'&&(audio.node||audio.simple);
 const t=audio.failed?'Audio unavailable':audio.muted?'Sound off':on?(audio.simple?'Audio active (basic)':'Audio active'):'Press a pedal for sound';
 if(n.textContent!==t){n.textContent=t;n.classList.toggle('on',!!on&&!audio.muted)}};
setInterval(audioNote,400);
const wake=()=>{try{audio.start()}catch(e){audio.failed=true;console.warn(e)}};
$('#two').onclick=e=>{wake();rev.two=!rev.two;e.currentTarget.classList.toggle('on',rev.two)};
$('#auto').onclick=e=>{wake();rev.auto=!rev.auto;rev.clock=0;e.currentTarget.classList.toggle('on',rev.auto)};
for(const[id,key]of[['gas','padGas'],['brake','padBrake']]){const pad=$('#'+id);
 const press=e=>{const r=pad.getBoundingClientRect();rev[key]=clampTo((r.bottom-e.clientY)/r.height*1.35,.15,1)};
 pad.onpointerdown=e=>{wake();pad.setPointerCapture(e.pointerId);press(e)};pad.onpointermove=e=>{if(rev[key])press(e)};pad.onpointerup=pad.onpointercancel=()=>rev[key]=0}
const typing=e=>e.target.matches('input:not([type=range]):not([type=checkbox]),textarea,select');
addEventListener('keydown',e=>{if(typing(e)||$('dialog[open]')||e.ctrlKey||e.metaKey||e.altKey)return;const k=e.key.toLowerCase();if(k==='w'||k==='arrowup'){rev.keyGas=true}else if(k==='s'||k==='arrowdown'){rev.keyBrake=true}else return;e.preventDefault();wake()});
addEventListener('keyup',e=>{const k=e.key.toLowerCase();if(k==='w'||k==='arrowup')rev.keyGas=false;if(k==='s'||k==='arrowdown')rev.keyBrake=false});
addEventListener('blur',()=>{rev.keyGas=rev.keyBrake=false;rev.padGas=rev.padBrake=0});

function engineStep(now){requestAnimationFrame(engineStep);const dt=Math.min(.05,(now-rev.last)/1000||.016);rev.last=now;
 if(Drag.active){Drag.step(dt);return}
 const electric=audio.kind==='Electric',red=M?.red||7000,idle=electric?0:850,eng=M?.curve;
 let gas=Math.max(rev.keyGas?1:0,rev.padGas),brake=Math.max(rev.keyBrake?1:0,rev.padBrake);
 if(rev.auto){rev.clock=(rev.clock+dt)%2.6;if(rev.clock<.55||(rev.clock>.8&&rev.clock<1.1))gas=1}
 const held=M?.curve?testStep(dt):null,blown=T.mode==='blown';
 if(held!=null){gas=blown?0:1;brake=0}
 rev.gas+=(gas-rev.gas)*Math.min(1,dt*18);rev.brake=brake;
 const power=eng?.length?clampTo(interp(eng,Math.max(rev.rpm,eng[0][0]))/(M.nm||1),.35,1):.8;
 rev.cut-=dt;const cut=rev.cut>0;
 if(held!=null)rev.rpm=held;else{
 if(!cut)rev.rpm+=rev.gas*power*13000*dt;
 rev.rpm-=((1-rev.gas)*(1500+rev.rpm*.5)+(cut?9000:0)+brake*1500*(1-rev.gas))*dt;
 const limit_=rev.two||audio.tone==='antilag'&&brake>0?Math.min(4500,red*.62):red;
 if(held==null&&rev.rpm>=limit_&&gas>.3){rev.rpm=limit_;rev.cut=.045+Math.random()*.02;if((rev.two||audio.setup.pops)&&Math.random()<.8){audio.pop();show?.flame(.7+Math.random()*.5)}else if(!electric&&Math.random()<.25)show?.flame(.55)}
 rev.rpm=Math.max(idle,Math.min(rev.rpm,red+50))}
 const spool=audio.setup.sc&&!audio.setup.turbo?rev.rpm/red:clampTo((rev.rpm-1700)/2300,0,1);
 const lag=audio.tone==='antilag';
 rev.boost+=((blown?0:M?.boost||0)*(lag&&rev.rpm>3000?Math.max(rev.gas,.6):rev.gas)*spool-rev.boost)*Math.min(1,dt*(gas?2.6:11));
 if(T.mode==='endure'&&audio.setup.pops&&Math.random()<dt*4){audio.pop();show?.flame(.8)}
 if(rev.prevGas>.6&&gas<.2){if(audio.setup.turbo&&(M?.boost||0)>2&&rev.rpm>2800)audio.blowOff(M.boost);if(rev.rpm>red*.65&&!electric){show?.flame(1.1);if(audio.setup.pops)audio.pop()}}
 if((audio.setup.pops||lag)&&!blown&&gas<.05&&rev.rpm>3000&&Math.random()<dt*(lag?16:8)){audio.pop();if(Math.random()<.55)show?.flame(.55)}
 rev.prevGas=gas;
 show?.setBrake(brake);audio.update(rev.rpm,rev.gas,rev.boost,blown||rev.cut>0);
 show?.roll(!blown&&(gas>0||rev.roll>.5)?(rev.roll=rev.rpm/red*14):(rev.roll=(rev.roll||0)*Math.max(0,1-dt*(1.2+brake*5))));
 $('#gas').style.setProperty('--v',rev.gas*100+'%');$('#brake').style.setProperty('--v',brake*100+'%');$('#gas').classList.toggle('down',gas>0);$('#brake').classList.toggle('down',brake>0);
 tach(red,electric)}
let tachFill=null,tachKey='';
function tach(red,electric){const[g,w,h]=CSSW($('#tach'));if(!w)return;
 const top=Math.ceil(red/1000+.6),r=Math.min(w*.3,h*.52),cx=r+8,cy=h*.56,a0=Math.PI*.75,span=Math.PI*1.5,A=v=>a0+v/(top*1000)*span;
 g.lineCap='butt';g.lineWidth=r*.12;g.strokeStyle='#ffffff14';g.beginPath();g.arc(cx,cy,r*.9,a0,a0+span);g.stroke();
 g.strokeStyle='#ff2d5566';g.beginPath();g.arc(cx,cy,r*.9,A(red),a0+span);g.stroke();
 if(tachKey!==w+'x'+h){tachKey=w+'x'+h;tachFill=g.createLinearGradient(cx-r,cy,cx+r,cy);tachFill.addColorStop(0,'#ffc400');tachFill.addColorStop(1,'#ff2d55')}g.strokeStyle=tachFill;g.beginPath();g.arc(cx,cy,r*.9,a0,A(rev.rpm));g.stroke();
 g.textAlign='center';g.textBaseline='middle';g.font=`600 ${Math.max(9,r*.13)}px Rajdhani,sans-serif`;
 for(let i=0;i<=top*2;i++){const a=A(i*500),big=i%2===0;g.strokeStyle=i*500>=red?'#ff2d55':'#cfd5df';g.lineWidth=big?2:1;g.beginPath();g.moveTo(cx+Math.cos(a)*r*(big?.7:.76),cy+Math.sin(a)*r*(big?.7:.76));g.lineTo(cx+Math.cos(a)*r*.82,cy+Math.sin(a)*r*.82);g.stroke();if(big){g.fillStyle='#cfd5df';g.fillText(i/2,cx+Math.cos(a)*r*.57,cy+Math.sin(a)*r*.57)}}
 const a=A(rev.rpm);g.strokeStyle='#ff3b30';g.lineWidth=3;g.shadowColor='#ff3b30';g.shadowBlur=12;g.beginPath();g.moveTo(cx-Math.cos(a)*r*.1,cy-Math.sin(a)*r*.1);g.lineTo(cx+Math.cos(a)*r*.83,cy+Math.sin(a)*r*.83);g.stroke();g.shadowBlur=0;g.fillStyle='#e9ecf2';g.beginPath();g.arc(cx,cy,r*.07,0,7);g.fill();
 const x=cx+r+(w-cx-r)/2;
 g.fillStyle=rev.rpm>=red-120?'#ff2d55':'#fff';g.font=`700 ${Math.min(40,(w-cx-r)*.24)}px Orbitron,sans-serif`;g.fillText(Math.round(rev.rpm),x,h*.26);
 g.fillStyle='#8b93a3';g.font='600 11px Rajdhani,sans-serif';g.fillText('RPM',x,h*.45);
 const bw=(w-cx-r)*.8,bx=x-bw/2,by=h*.66,max=Math.max(10,Math.ceil((M?.boost||0)/10)*10),n=20;
 for(let i=0;i<n;i++){g.fillStyle=rev.boost/max>i/n+.02?(i>n*.75?'#ff2d55':'#4dabf7'):'#ffffff14';g.fillRect(bx+i*bw/n,by,bw/n-2,9)}
 g.fillStyle='#8b93a3';g.fillText(electric?'ELECTRIC':M?.boost?'BOOST '+rev.boost.toFixed(1)+' / '+Math.round(M.boost)+' PSI':'NATURALLY ASPIRATED',x,by+23)}
requestAnimationFrame(engineStep);
addEventListener('resize',()=>{if(M)dyno()});

// ---- start-up ---------------------------------------------------------------
$('#q').oninput=list;
for(const c of INDEX.cars)c.name=c.name.replace(/vehiclesData\.(\w+)\.\w+/g,(m,x)=>x[0].toUpperCase()+x.slice(1).replace(/_/g,' '));
list();
window.addEventListener('pywebviewready',()=>{const sync=$('#sync'),gear=$('#gear'),status=$('#status'),dlg=$('#dlg');sync.hidden=gear.hidden=false;
 const labels={vehicles:'BeamNG vehicles folder (configs are saved here)',launcher:'BeamMP launcher folder (has Launcher.log)',content:'Game vehicles folder (BeamNG.drive\\content\\vehicles)'};
 gear.onclick=async()=>{const cur=await api().get_settings(),box=$('#paths');box.replaceChildren(...Object.entries(labels).map(([k,t])=>{const i=el('input',{'data-k':k,value:cur[k]});return el('div',{},el('small',{},t),el('div',{class:'bar'},i,el('button',{onclick:async()=>{const d=await api().browse();if(d)i.value=d}},'Browse')))}));dlg.showModal()};
 $('#savepaths').onclick=async()=>{await api().save_settings(Object.fromEntries([...document.querySelectorAll('#paths input')].map(i=>[i.dataset.k,i.value])));dlg.close();V3.sig='';if(car)load(car.info)};
 sync.onclick=async()=>{if(!confirm('Rescan the mods from the last server you joined? This can take a few minutes. Unsaved edits are lost.'))return;sync.disabled=true;await api().sync();
  const poll=setInterval(async()=>{const st=await api().status();if(st.running){status.textContent=`Scanning ${st.done}/${st.total}: ${st.text}`;return}clearInterval(poll);sync.disabled=false;
   if(st.error){status.textContent='Sync failed: '+st.error;return}
   const r=st.result;sessionStorage.setItem('note',`Synced ${r.cars} cars from ${r.mods} mods (server joined ${r.joined}). ${r.missing} not downloaded, ${r.unreadable} files unreadable.`);location.reload()},700)};
 status.textContent=sessionStorage.getItem('note')||INDEX.cars.length+' cars · database from '+INDEX.built;
 api().warm3d?.();
 api().check_update?.().then(u=>{const b=$('#update');if(!u.new)return;b.textContent='Update to version '+u.new;b.hidden=false;
  b.onclick=async()=>{if(!confirm('Install version '+u.new+'?\n\n'+(u.notes||'')))return;b.disabled=true;const r=await api().install_update();
   if(r.error){status.textContent='Update failed: '+r.error;b.disabled=false;return}b.textContent='Close and reopen the app to finish'}});
 api().get_settings().then(c=>{const lost=[!c.vehicles&&'BeamNG',!c.launcher&&'BeamMP'].filter(Boolean);if(lost.length){status.textContent=lost.join(' and ')+' folder not found. Choose it in Settings.';gear.onclick()}})});

// ---- anything unexpected is logged, and the view can be reset without restarting ----
let reports=0;
function crashed(what){if(/ResizeObserver/.test(what))return;if(reports++<20)api()?.log_error?.(String(what).slice(0,4000));$('#toast').hidden=false}
addEventListener('error',e=>crashed(e.error?.stack||e.message));
addEventListener('unhandledrejection',e=>crashed(e.reason?.stack||e.reason));
$('#recover').onclick=()=>{$('#toast').hidden=true;V3.sig='';held={model:null,meshes:{}};testReset();show?.disposeCar();if(show)show.paused=false;if(car)render()};
$('#dismiss').onclick=()=>$('#toast').hidden=true;
