const STATES=['Missouri','Illinois','Indiana','California','Nebraska','North Dakota','Pennsylvania'];
const STATE_NAMES={MO:'Missouri',IL:'Illinois',IN:'Indiana',CA:'California',NE:'Nebraska',ND:'North Dakota',PA:'Pennsylvania'};
const FALLBACK={Missouri:[38.4561,-92.2884],Illinois:[40,-89.2],Indiana:[39.8,-86.1],California:[36.8,-119.4],Nebraska:[41.5,-99.9],'North Dakota':[47.5,-100.5],Pennsylvania:[40.9,-77.8]};
let rows=[], initialized=false, lastPayload='';
const selection=new Set();
const maps={},layers={};
const $=id=>document.getElementById(id);
function normalizeState(v=''){v=String(v).trim();return STATE_NAMES[v.toUpperCase()]||STATES.find(s=>s.toLowerCase()===v.toLowerCase())||v}
function norm(v=''){return String(v).trim().toLowerCase().replace(/\s+/g,' ').replace(/[^a-z0-9 ]/g,'')}
function isTrue(v=''){return ['true','yes','y','1'].includes(String(v).trim().toLowerCase())}

function flag(v){
 const s=String(v??'').trim().toLowerCase();
 return isTrue(s)?true:['false','no','n','0'].includes(s)?false:null;
}
function flags(r){
 const cat=String(r['Map Category']||r['Map Category (Automatic)']||r.Status||'').trim().toLowerCase();
 return {member:flag(r.Member??r['Member Status'])??(cat==='member'),contacted:flag(r.Contacted??r['Contacted Status'])??(/^contacted\b/.test(cat)),mailed:flag(r.Mailed??r['Handwritten Letter Mailed Out'])};
}
function hasCoords(r){
 const a=String(r.Latitude??'').trim(),b=String(r.Longitude??'').trim();
 return !!a&&!!b&&Number.isFinite(Number(a))&&Number.isFinite(Number(b))&&Math.abs(Number(a))<=90&&Math.abs(Number(b))<=180;
}
function fromApi(data){
 if(!Array.isArray(data))throw Error('Unexpected map data');
 return data.map(r=>({'School/District':r.school_district,State:r.state,City:r.city,Address:r.address,ZIP:r.zip,Member:r.member,Contacted:r.contacted,Mailed:r.mailed,Status:r.status,Latitude:r.latitude,Longitude:r.longitude})).filter(r=>r['School/District']);
}
function dedupe(input){
 const seen=new Map();
 for(const raw of input){const r={...raw,State:normalizeState(raw.State),f:flags(raw)};
  const k=[r.State,norm(r['School/District']),norm(r.City)].join('|'),p=seen.get(k);
  if(!p){seen.set(k,r);continue}
  seen.set(k,{...(!hasCoords(p)&&hasCoords(r)?r:p),f:{member:p.f.member||r.f.member,contacted:p.f.contacted||r.f.contacted,mailed:p.f.mailed===true||r.f.mailed===true?true:p.f.mailed===false||r.f.mailed===false?false:null}});
 }
 return [...seen.values()];
}
function matches(r,filters,q=''){
 const m=filters.has('member'),n=filters.has('nonmember'),f=r.f;
 if(m!==n&&f.member!==m)return false;
 if(filters.has('contacted')&&!f.contacted)return false;
 if(filters.has('mailed')&&f.mailed!==true)return false;
 if(filters.has('untouched')&&(f.member||f.contacted||f.mailed!==false))return false;
 return !q||norm([r['School/District'],r.City,r.State,r.ZIP].join(' ')).includes(q);
}
function color(f){return f.member?'#4aa3ff':f.mailed?'#c58aff':f.contacted?'#ff9f1c':'#ff5d63'}
function esc(x=''){return String(x).replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
function popup(r){const f=r.f;return '<div class="popup-title">'+esc(r['School/District'])+'</div><div class="district-badges"><span>'+(f.member?'Member':'Non-member')+'</span><span>'+(f.contacted?'Contacted':'Not contacted')+'</span><span>'+(f.mailed===true?'Mailed':f.mailed===false?'Not mailed':'Mailing not tracked')+'</span></div><div class="popup-row">'+esc(r.Address||r['Street Address']||'')+'<br>'+esc(r.City||'')+', '+esc(r.State)+' '+esc(r.ZIP||r.Zipcode||'')+'</div>'}
function installDarkTileStyle(){
  if(document.getElementById('osm-dark-filter')) return;
  const style=document.createElement('style');
  style.id='osm-dark-filter';
  style.textContent=`
    .leaflet-tile-pane {
      filter: invert(1) hue-rotate(180deg) brightness(.62) contrast(1.28) saturate(.72);
    }
    .leaflet-container {
      background:#07111f;
    }
  `;
  document.head.appendChild(style);
}

function makeMap(state,index){
  const map=L.map(`map-${index}`,{zoomControl:false,attributionControl:true,scrollWheelZoom:false,doubleClickZoom:true,touchZoom:true,dragging:true,tap:true,keyboard:false,boxZoom:false});
  L.control.zoom({position:'bottomleft'}).addTo(map);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',{
    subdomains:'abc',
    maxZoom:19,
    attribution:'&copy; OpenStreetMap contributors'
  }).addTo(map);
  maps[state]=map;
  layers[state]=L.layerGroup().addTo(map);
  map.setView(FALLBACK[state],5);
}

function build(){installDarkTileStyle();const grid=$('mapsGrid');grid.innerHTML='';STATES.forEach((state,index)=>{const card=document.createElement('section');card.className='map-card';card.innerHTML=`<div id="map-${index}" class="map-canvas"></div><div class="map-title"><div class="name">${state}</div><div class="count" id="count-${index}"></div></div>`;grid.appendChild(card);makeMap(state,index)});render();setTimeout(()=>Object.values(maps).forEach(m=>m.invalidateSize()),250)}

function render(fit=false){
 if(!initialized)return;
 const q=norm($('schoolSearch').value),stateChoice=$('stateSelect').value;
 const pool=rows.filter(r=>STATES.includes(r.State)&&(!stateChoice||stateChoice===r.State));
 document.querySelector('[data-filter="untouched"]').disabled=!pool.some(r=>r.f.mailed!==null);
 if(!pool.some(r=>r.f.mailed!==null)&&selection.delete('untouched'))updateControls();
 const visible=pool.filter(r=>matches(r,selection,q)),mapped=visible.filter(hasCoords);
 const cards=[...$('mapsGrid').children];
 $('mapsGrid').classList.toggle('single-state',!!stateChoice);
 $('stats').textContent=visible.length?visible.length.toLocaleString()+' matching · '+mapped.length.toLocaleString()+' mapped':'No matching districts';
 $('summary').textContent='Members '+pool.filter(r=>r.f.member).length.toLocaleString()+'  |  Contacted '+pool.filter(r=>r.f.contacted).length.toLocaleString()+'  |  '+(pool.some(r=>r.f.mailed!==null)?'Mailed '+pool.filter(r=>r.f.mailed===true).length.toLocaleString():'Mailing not tracked');
 STATES.forEach((state,i)=>{
  cards[i].hidden=!!stateChoice&&state!==stateChoice;
  if(cards[i].hidden)return;
  const layer=layers[state],bounds=[];layer.clearLayers();
  for(const r of mapped.filter(x=>x.State===state)){
   const point=[Number(r.Latitude),Number(r.Longitude)],f=r.f;
   L.circleMarker(point,{radius:q?9:6,weight:f.mailed?2.8:1.4,color:f.mailed?'#e3c7ff':'#fff',fillColor:color(f),fillOpacity:.96,interactive:true,bubblingMouseEvents:false}).bindPopup(popup(r),{maxWidth:280}).addTo(layer);
   bounds.push(point);
  }
  $('count-'+i).textContent=bounds.length.toLocaleString()+' mapped';
  maps[state].invalidateSize({pan:false});
  if(fit){if(bounds.length)maps[state].fitBounds(bounds,{padding:[24,24],maxZoom:stateChoice?10:7});else maps[state].setView(FALLBACK[state],5)}
 });
}
function updateControls(){
 document.querySelectorAll('[data-filter]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.filter==='all'?!selection.size:selection.has(btn.dataset.filter))));
}
document.querySelectorAll('[data-filter]').forEach(btn=>btn.addEventListener('click',()=>{
 const k=btn.dataset.filter;
 if(k==='all')selection.clear();
 else if(selection.has(k))selection.delete(k);
 else if(k==='untouched'){selection.clear();selection.add(k)}
 else{selection.delete('untouched');selection.add(k)}
 updateControls();render();
}));
$('stateSelect').addEventListener('change',()=>render(true));
let searchTimer;
$('schoolSearch').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>render(true),180)});
$('refreshBtn').addEventListener('click',loadData);
async function loadData(){
 $('refreshBtn').disabled=true;
 try{
  const headers={};
  const displayToken=new URLSearchParams(location.search).get('display');
  if(displayToken)headers['x-rise-display-token']=displayToken;
  const r=await fetch('/api/schools',{cache:'no-store',credentials:'same-origin',headers});
  if(r.status===401){$('loading').hidden=false;$('loading').textContent='Private map. This device is not authorized.';return;}
  if(!r.ok)throw Error('Source returned '+r.status);
  const payload=await r.text();
  if(initialized&&payload===lastPayload){$('lastSync').textContent='Checked '+new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});return;}
  const next=dedupe(fromApi(JSON.parse(payload)));
  if(!next.length)throw Error('No districts returned');
  rows=next;lastPayload=payload;
  $('loading').hidden=true;
  if(!initialized){initialized=true;build();render(true)}else render();
  $('lastSync').textContent='Updated '+new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
 }catch(e){
  if(initialized)$('lastSync').textContent='Refresh failed · showing last loaded data';
  else{$('loading').hidden=false;$('loading').textContent='Could not load the map data. Tap Refresh to retry.'}
 }finally{$('refreshBtn').disabled=false}
}
updateControls();loadData();

const clockZone='America/Chicago';
const timeFmt=new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',timeZone:clockZone});
const timedDayFmt=new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:clockZone});
const allDayFmt=new Intl.DateTimeFormat('en-US',{weekday:'long',month:'long',day:'numeric',timeZone:'UTC'});
function calendarLabel(e){
  if(e.allDay&&!/^\d{4}-\d{2}-\d{2}$/.test(e.start))return null;
  const start=new Date(e.allDay?e.start+'T12:00:00Z':e.start),end=new Date(e.end);
  if(!Number.isFinite(+start)||!Number.isFinite(+end))return null;
  return [(e.allDay?allDayFmt:timedDayFmt).format(start),e.allDay?'All day':timeFmt.format(start)+' – '+timeFmt.format(end)];
}
function showDisplayCalendar(on){
  $('mapView').setAttribute('aria-pressed',String(!on));$('calendarView').setAttribute('aria-pressed',String(on));
  $('mapsGrid').hidden=on;document.querySelector('.dashboard-controls').hidden=on;
  $('officeCalendar').hidden=!on;$('app').classList.toggle('calendar-active',on);
  if(!on){if(initialized)requestAnimationFrame(()=>Object.values(maps).forEach(m=>m.invalidateSize({pan:false})));return;}
  refreshCalendar();
}
async function refreshCalendar(){
  $('calendarStatus').textContent='Loading office calendar…';$('calendarEvents').replaceChildren();
  try{
    const headers={};const token=new URLSearchParams(location.search).get('display');
    if(token)headers['x-rise-display-token']=token;
    const r=await fetch('/api/office-calendar',{credentials:'same-origin',cache:'no-store',headers});
    if(!r.ok){$('calendarStatus').textContent=r.status===401?'Private calendar. This device is not authorized.':'Calendar not available yet.';return;}
    const data=await r.json();let count=0;
    for(const e of data.events||[]){
      const label=calendarLabel(e);if(!label)continue;
      const card=document.createElement('article');card.className='office-event';
      const title=document.createElement('strong');title.textContent=e.title;
      const when=document.createElement('span');when.textContent=label.join(' · ');
      card.append(title,when);$('calendarEvents').append(card);count++;
    }
    $('calendarStatus').textContent=count?'Upcoming · Central time':'No events selected for the office display.';
  }catch{$('calendarStatus').textContent='Could not load the office calendar.';}
}
$('mapView').addEventListener('click',()=>showDisplayCalendar(false));
$('calendarView').addEventListener('click',()=>showDisplayCalendar(true));

setInterval(()=>{if(document.hidden||$('refreshBtn').disabled)return;loadData();if(!$('officeCalendar').hidden)refreshCalendar();},10*60*1000);
