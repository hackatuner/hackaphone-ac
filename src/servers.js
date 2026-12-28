// ---- servers: profile switcher, players online, fullscreen --------------------
const BRANDS=['Acura','Alfa Romeo','Aston Martin','Audi','Bentley','BMW','Bruckell','Bugatti','Buick','Burnside','Cadillac','Cherrier','Chevrolet','Chrysler','Civetta','Dodge','ETK','Ferrari','Fiat','Ford','Gavril','GMC','Hirochi','Honda','Hyundai','Ibishu','Infiniti','Jaguar','Jeep','Kia','Lamborghini','Land Rover','Lexus','Lincoln','Maserati','Mazda','McLaren','Mercedes','Mitsubishi','Nissan','Porsche','RAM','Range Rover','Rolls-Royce','Soliad','SP','Subaru','Tesla','Toyota','Volkswagen','Volvo','Wentward','Autobello'];
function brandOf(c){const t=(c.brand||'')||BRANDS.find(b=>new RegExp('\\b'+b+'\\b','i').test(c.name))||'';return t.replace(/-Benz$/i,'')}
function brandBadge(c){const b=brandOf(c);if(!b)return null;let h=0;for(const ch of b.toLowerCase())h=(h*31+ch.charCodeAt(0))%360;
 return el('span',{class:'brand-badge',style:`--h:${h}`,title:b},el('i',{},b.length<=3?b.toUpperCase():b[0].toUpperCase()),b)}

let profiles=[],activeProfile='',serverNow=null;
const profileName=()=>profiles.find(p=>p.id===activeProfile);
function compatBadge(){const p=profileName();if(!p)return null;const missing=p.mods-p.have;
 return el('div',{class:'compat'+(missing?' warn':'')},missing?`Built for ${p.name} · ${missing} of its mods aren't downloaded, so join it once`:`✓ Only uses parts from ${p.name}'s mods and the base game`)}

async function loadProfiles(){const r=await api()?.servers?.();if(!r)return;profiles=r.profiles;activeProfile=r.active;window.cachedMods=r.cache;
 const sel=$('#profile');sel.hidden=false;$('#lists').hidden=false;
 sel.replaceChildren(el('option',{value:''},'Last server joined'),el('option',{value:'all'},'All cached mods (slow first build)'),...profiles.map(p=>el('option',{value:p.id,disabled:p.mods?false:'disabled'},p.mods?`${p.name} (${p.have} of ${p.mods} mods)`:`${p.name} (join once to list its mods)`)));
 sel.value=activeProfile;if(car)render();
 if(!r.ready)setTimeout(loadProfiles,6000)}
function followScan(message){const status=$('#status');const poll=setInterval(async()=>{const st=await api().status();if(st.running){status.textContent=`${message} ${st.done}/${st.total}: ${st.text}`;return}clearInterval(poll);$('#profile').disabled=false;
  if(st.error){status.textContent='Could not switch: '+st.error;loadProfiles();return}
  sessionStorage.setItem('note',`${st.result.cars} cars from ${st.result.mods} mods${st.result.missing?` · ${st.result.missing} mods not downloaded`:''}`);location.reload()},700)}
$('#profile').onchange=async e=>{if(!confirm('Switch the car list to this server? Unsaved edits are lost. The first time can take a few minutes.')){e.target.value=activeProfile;return}
 e.target.disabled=true;const r=await api().use_profile(e.target.value);if(r.error){$('#status').textContent=r.error;e.target.disabled=false;e.target.value=activeProfile;return}followScan('Switching')};

// custom lists, for servers whose logs are gone
function editList(){const dlg=$('#listdlg'),p=profileName(),chosen_=new Set();
 const name=el('input',{placeholder:'List name',value:p?.custom?p.name:''}),q=el('input',{placeholder:'Search mods…'}),box=el('div',{class:'modlist'});
 const rows=(window.cachedMods||[]).map(m=>{const c=el('input',{type:'checkbox',value:m,onchange:e=>{e.target.checked?chosen_.add(m):chosen_.delete(m);count()}});return{m,row:el('label',{},c,m)}});
 const total=el('small',{}),count=()=>total.textContent=chosen_.size+' mods selected';count();
 box.append(...rows.map(r=>r.row));q.oninput=()=>{const v=q.value.toLowerCase();for(const r of rows)r.row.hidden=!r.m.includes(v)};
 dlg.replaceChildren(el('h3',{},p?.custom?'Edit server list':'New server list'),name,q,box,total,el('div',{class:'bar'},
  el('button',{class:'go',onclick:async()=>{const r=await api().save_server_list(p?.custom?p.id:'',name.value,[...chosen_]);if(r.error){total.textContent=r.error;return}dlg.close();loadProfiles()}},'Save list'),el('button',{onclick:()=>dlg.close()},'Cancel')));
 dlg.showModal()}
$('#lists').onclick=editList;

// players online
async function copyText(text,button){try{await navigator.clipboard.writeText(text)}catch{const t=el('textarea',{});t.value=text;$('#players').append(t);t.select();document.execCommand('copy');t.remove()}
 if(button){const old=button.textContent;button.textContent='Copied';setTimeout(()=>button.textContent=old,1200)}}
function playerRows(){const q=$('#pq').value.toLowerCase(),list=(serverNow?.list||[]).filter(n=>n.toLowerCase().includes(q));
 $('#plist').replaceChildren(...(list.length?list.map(n=>el('div',{},el('i',{class:'dot'}),n)):[el('small',{},serverNow?.state==='online'?(q?'Nobody by that name is on.':'Nobody is on right now.'):'')]))}
function drawServer(){const s=serverNow||{state:'loading'},on=s.state==='online';
 $('#online').classList.toggle('live',on);$('#online span').textContent=on?`${s.players} / ${s.max} Online`:'Players Online';
 if($('#players').hidden)return;
 $('#pname').textContent=s.name||'No server yet';
 $('#pinfo').textContent=on?`${s.map} · ${s.address} · updated ${s.age}s ago${s.stale?' (connection trouble)':''}`:
  {loading:'Fetching the public server list…',offline:'This server is not on the public list right now. It may be down or private.',nolist:'The BeamMP server list can’t be reached. Check your connection.',none:'Join a server once, or save it as a favorite in BeamMP, and it shows here.'}[s.state]||'';
 $('#pcount').textContent=on?`${s.players} / ${s.max}`:'';
 $('#copyip').disabled=!s.address;playerRows()}
async function pollServer(){if(!api()?.server_status)return;try{serverNow=await api().server_status()}catch{serverNow={state:'nolist'}}drawServer();
 if(serverNow.state==='loading')setTimeout(pollServer,3000)}
$('#online').onclick=()=>{$('#players').hidden=!$('#players').hidden;drawServer();if(!$('#players').hidden)pollServer()};
$('#pclose').onclick=()=>$('#players').hidden=true;$('#pq').oninput=playerRows;
$('#copyip').onclick=e=>copyText(serverNow.address,e.currentTarget);
$('#share').onclick=e=>{if(!car){$('#pnote').textContent='Pick a car first.';return}copyText(JSON.stringify(buildConfig()),e.currentTarget);$('#pnote').textContent='The .pc text is on your clipboard. Paste it into Discord.'};
$('#launch').onclick=async()=>{const r=await api().launch_beammp();$('#pnote').textContent=r.error||'BeamMP is starting. Pick the server in the game’s server list.'};

// fullscreen
async function fullScreen(on){const now=await api()?.fullscreen?.(on??null);if(now!==undefined)$('#fs').classList.toggle('on',now)}
$('#fs').onclick=()=>fullScreen();
addEventListener('keydown',e=>{if(e.key==='F11'){e.preventDefault();fullScreen()}else if(e.key==='Escape'&&$('#fs').classList.contains('on')&&!$('dialog[open]')){fullScreen(false)}});

window.addEventListener('pywebviewready',()=>{$('#online').hidden=false;$('#fs').hidden=false;loadProfiles();setTimeout(pollServer,1500);setInterval(()=>{if(!document.hidden)pollServer()},30000)});
