const STATES=['Missouri','Illinois','Indiana','California','Nebraska','North Dakota','Pennsylvania'];
const STATE_NAMES={MO:'Missouri',IL:'Illinois',IN:'Indiana',CA:'California',NE:'Nebraska',ND:'North Dakota',PA:'Pennsylvania'};
const FALLBACK={Missouri:[38.4561,-92.2884],Illinois:[40,-89.2],Indiana:[39.8,-86.1],California:[36.8,-119.4],Nebraska:[41.5,-99.9],'North Dakota':[47.5,-100.5],Pennsylvania:[40.9,-77.8]};
let rows=[], initialized=false, lastPayload='', workList=false, page=0;
const pageSize=24;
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
 if(filters.has('ready')&&(f.member||!f.contacted||f.mailed!==false))return false;
 return !q||norm([r['School/District'],r.City,r.State,r.ZIP].join(' ')).includes(q);
}
function markerRank(f){return f.member?3:f.contacted?2:f.mailed?1:0}
function markerStyle(f, searching=false){
 const rank=markerRank(f);
 return {radius:[2.5,4.5,6,9][rank]+(searching?2.5:0),
  weight:f.mailed?2.1:rank===0?.55:1.2,
  color:f.mailed?'#e3c7ff':rank===0?'#ff7378':'#fff',
  fillColor:['#ff5d63','#c58aff','#ff9f1c','#4aa3ff'][rank],
  fillOpacity:rank===0&&!searching?.66:.96,interactive:true,bubblingMouseEvents:false};
}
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

function build(){installDarkTileStyle();const grid=$('mapsGrid');grid.innerHTML='';STATES.forEach((state,index)=>{const card=document.createElement('section');card.className='map-card';card.innerHTML=`<div id="map-${index}" class="map-canvas"></div><div class="map-title"><button type="button" class="map-state-button" data-focus-state="${state}">${state}</button><div class="count" id="count-${index}"></div></div><div class="state-progress" id="progress-${index}" aria-label="${state} outreach progress"></div>`;grid.appendChild(card);card.querySelector('[data-focus-state]').addEventListener('click',()=>{$('stateSelect').value=state;page=0;render(true)});makeMap(state,index)});render();setTimeout(()=>Object.values(maps).forEach(m=>m.invalidateSize()),250)}

function render(fit=false){
 if(!initialized)return;
 const q=norm($('schoolSearch').value),stateChoice=$('stateSelect').value;
 const pool=rows.filter(r=>STATES.includes(r.State)&&(!stateChoice||stateChoice===r.State));
 const tracking=pool.some(r=>r.f.mailed!==null);
 for(const key of ['untouched','ready']){
  document.querySelector('[data-filter="'+key+'"]').disabled=!tracking;
  if(!tracking&&selection.delete(key))updateControls();
 }
 const visible=pool.filter(r=>matches(r,selection,q)),mapped=visible.filter(hasCoords);
 const cards=[...$('mapsGrid').children];
 $('emailState').disabled=!stateChoice;
 $('emailState').title=stateChoice?'Review and queue the red-dot list':'Select a state first';
 $('mapsGrid').classList.toggle('single-state',!!stateChoice);
 $('stats').textContent=visible.length?visible.length.toLocaleString()+' matching · '+mapped.length.toLocaleString()+' mapped':'No matching districts';
 $('summary').textContent='Members '+pool.filter(r=>r.f.member).length.toLocaleString()+'  |  Contacted '+pool.filter(r=>r.f.contacted).length.toLocaleString()+'  |  '+(pool.some(r=>r.f.mailed!==null)?'Mailed '+pool.filter(r=>r.f.mailed===true).length.toLocaleString():'Mailing not tracked');
 STATES.forEach((state,i)=>{
  cards[i].hidden=!!stateChoice&&state!==stateChoice;
  if(cards[i].hidden)return;
  renderProgress(state,i);
  if(workList)return;
  const layer=layers[state],bounds=[];layer.clearLayers();
  for(const r of mapped.filter(x=>x.State===state).sort((a,b)=>markerRank(a.f)-markerRank(b.f))){
   const point=[Number(r.Latitude),Number(r.Longitude)],f=r.f;
   L.circleMarker(point,markerStyle(f,!!q)).bindPopup(popup(r),{maxWidth:280}).addTo(layer);
   bounds.push(point);
  }
  $('count-'+i).textContent=bounds.length.toLocaleString()+' mapped';
  maps[state].invalidateSize({pan:false});
  if(fit){if(bounds.length)maps[state].fitBounds(bounds,{padding:[24,24],maxZoom:stateChoice?10:7});else maps[state].setView(FALLBACK[state],5)}
 });
 if(workList)renderWorkList(visible);
}
function updateControls(){
 document.querySelectorAll('[data-filter]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.filter==='all'?!selection.size:selection.has(btn.dataset.filter))));
}
document.querySelectorAll('[data-filter]').forEach(btn=>btn.addEventListener('click',()=>{
 const k=btn.dataset.filter;
 if(k==='all')selection.clear();
 else if(selection.has(k))selection.delete(k);
 else if(k==='untouched'||k==='ready'){selection.clear();selection.add(k);showWorkList(true);}
 else{selection.delete('untouched');selection.delete('ready');selection.add(k)}
 page=0;updateControls();render();
}));
$('stateSelect').addEventListener('change',()=>{page=0;render(true)});
let searchTimer;
$('schoolSearch').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{page=0;render(true)},180)});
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

setInterval(()=>{if(!document.hidden&&!$('refreshBtn').disabled)loadData();},10*60*1000);

function showWorkList(on){
 workList=on;page=0;
 $('mapsGrid').hidden=on;$('districtList').hidden=!on;
 $('mapView').setAttribute('aria-pressed',String(!on));$('listView').setAttribute('aria-pressed',String(on));
 render(!on);
}
function renderWorkList(visible){
 const name=r=>r['School/District']||'';
 const list=[...visible].sort((a,b)=>a.State.localeCompare(b.State)||name(a).localeCompare(name(b))||(a.City||'').localeCompare(b.City||''));
 const pages=Math.max(1,Math.ceil(list.length/pageSize));page=Math.min(page,pages-1);
 $('listTitle').textContent=selection.has('ready')?'Ready to mail':selection.has('untouched')?'Needs outreach':'District work list';
 $('listStatus').textContent=list.length?list.length.toLocaleString()+' districts · Page '+(page+1)+' of '+pages:'No districts match these filters.';
 $('pageBack').disabled=page===0;$('pageNext').disabled=page+1>=pages;
 const host=$('listRows');host.replaceChildren();
 for(const r of list.slice(page*pageSize,(page+1)*pageSize)){
  const card=document.createElement('article');card.className='district-list-card';
  const text=document.createElement('div'),title=document.createElement('strong');title.textContent=name(r);
  const locationLine=document.createElement('div');locationLine.className='muted';locationLine.textContent=[r.City,r.State].filter(Boolean).join(', ');
  const badges=document.createElement('div');badges.className='district-badges';
  for(const label of [r.f.member?'Member':'Non-member',r.f.contacted?'Contacted':'Not contacted',r.f.mailed===true?'Mailed':r.f.mailed===false?'Not mailed':'Mailing not tracked']){
   const chip=document.createElement('span');chip.textContent=label;badges.append(chip);
  }
  text.append(title,locationLine,badges);card.append(text);
  if(hasCoords(r)){
   const btn=document.createElement('button');btn.type='button';btn.textContent='Show on map';
   btn.addEventListener('click',()=>{
    $('stateSelect').value=r.State;showWorkList(false);
    const m=maps[r.State],pt=[Number(r.Latitude),Number(r.Longitude)];
    m.setView(pt,10);L.popup({maxWidth:280}).setLatLng(pt).setContent(popup(r)).openOn(m);
   });
   card.append(btn);
  }
  host.append(card);
 }
}
$('mapView').addEventListener('click',()=>showWorkList(false));
$('listView').addEventListener('click',()=>showWorkList(true));
$('pageBack').addEventListener('click',()=>{page=Math.max(0,page-1);render();$('districtList').scrollTop=0;});
$('pageNext').addEventListener('click',()=>{page++;render();$('districtList').scrollTop=0;});

function stateTotals(state){return rows.filter(r=>r.State===state);}
function redDots(group){return group.filter(r=>hasCoords(r)&&markerRank(r.f)===0);}
function stateProgress(group){
 const total=group.length,tracked=group.filter(r=>r.f.mailed!==null).length;
 return {total,tracked,segments:[
  ['On Pro',group.filter(r=>r.f.member).length,'pro'],
  ['Contacted',group.filter(r=>r.f.contacted).length,'contact'],
  ['Needs contact',group.filter(r=>markerRank(r.f)===0).length,'needs'],
  ['Mailed',tracked?group.filter(r=>r.f.mailed===true).length:null,'mail']
 ]};
}
function renderProgress(state,index){
 const host=$('progress-'+index);host.replaceChildren();
 const {total,tracked,segments}=stateProgress(stateTotals(state));
 for(const [label,count,tone] of segments){
  const line=document.createElement('div');line.className='progress-line progress-'+tone;
  const key=document.createElement('span');key.textContent=label;
  const meter=document.createElement('progress');meter.max=total||1;meter.value=count??0;meter.setAttribute('aria-label',label);
  const value=document.createElement('span');value.className='progress-value';
  value.textContent=count==null||!total?'—':Math.round(count/total*100)+'%';
  line.title=count==null?'Mailing status not tracked':count+' of '+total+(tone==='mail'&&tracked<total?' ('+tracked+' with mailing status)':'');
  line.append(key,meter,value);host.append(line);
 }
}
let reviewedState='';
$('emailState').addEventListener('click',()=>{
 const state=$('stateSelect').value;
 if(!state||!initialized)return;
 const group=redDots(stateTotals(state)).sort((a,b)=>a['School/District'].localeCompare(b['School/District'])||(a.City||'').localeCompare(b.City||''));
 reviewedState=state;
 $('emailTitle').textContent='Email '+state+' red-dot districts';
 $('emailSubject').textContent='Subject: Reach Map: '+state+' red-dot districts [request number]';
 $('emailDesc').textContent=state+' has '+group.length+' red-dot districts on the Reach Map. This list reflects the map at the time of sending.';
 const list=$('emailPreview');list.replaceChildren();
 for(const r of group){const li=document.createElement('li');li.textContent=r['School/District']+(r.City?' | '+r.City:'');list.append(li);}
 $('emailConfirm').disabled=!group.length;
 $('emailNotice').textContent=group.length?'Requests are checked twice an hour. The email uses the list at send time.':'There are no red dots to email.';
 $('emailDialog').showModal();
});
$('emailCancel').addEventListener('click',()=>$('emailDialog').close());
$('emailConfirm').addEventListener('click',async()=>{
 if(!reviewedState||$('emailConfirm').disabled)return;
 $('emailConfirm').disabled=true;
 try{
  const headers={'Content-Type':'application/json'};
  const token=new URLSearchParams(location.search).get('display');if(token)headers['x-rise-display-token']=token;
  const r=await fetch('/api/email-red-dots',{method:'POST',headers,credentials:'same-origin',body:JSON.stringify({state:reviewedState})});
  if(!r.ok)throw Error('Queue rejected');
  const result=await r.json();
  $('emailNotice').textContent=result.alreadyQueued?'A request for this state was already made this hour.':'Queued. Check your inbox after the next run, usually within 30 minutes.';
 }catch{ $('emailNotice').textContent='Could not queue the request. Please try again.';$('emailConfirm').disabled=false;}
});
