// app.js — Agenda UI. Views, quick-add parser, actions and backup are the
// original single-file app, unchanged; storage now goes through sync.js.
import * as Sync from './sync.js';

const $=s=>document.querySelector(s),$$=s=>document.querySelectorAll(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COLORS=['#4062bb','#e4572e','#2a9d8f','#e9a03b','#7b5ea7','#c44569','#6b6b66','#1f7a8c'];
const DEF=[{id:'lavoro',name:'Lavoro',c:COLORS[0]},{id:'personale',name:'Personale',c:COLORS[1]},{id:'casa',name:'Casa',c:COLORS[2]}];
const PRI=['Nessuna','Bassa','Media','Alta'],ST={todo:'Da fare',doing:'In corso',wait:'In attesa'};
const REC={'':'Non si ripete',d:'Ogni giorno',wd:'Giorni feriali',w:'Ogni settimana',m:'Ogni mese'},RECS={d:'Giornaliera',wd:'Feriali',w:'Settimanale',m:'Mensile'};
const EST=[0,10,15,30,45,60,90,120,180,240,360,480];
const VIEWS=[['oggi','Oggi'],['settimana','Settimana'],['bacheca','Bacheca'],['aree','Aree'],['report','Report'],['archivio','Archivio'],['preferenze','Preferenze']];
let areas=DEF.slice(),cap=6,tasks={},ready=false;
let f={q:'',area:'',pri:false},editId=null,editNew=false,esub=[],delArm=false,areaArm=null,oldArm=false,impArm=false,impText='',outArm=false;

/* dates */
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const today=()=>ymd(new Date());
const toD=s=>{const[y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const add=(s,n)=>{const d=toD(s);d.setDate(d.getDate()+n);return ymd(d)};
const cap1=s=>s.charAt(0).toUpperCase()+s.slice(1);
const fmt=s=>{if(!s)return'Senza data';const t=today();if(s===t)return'Oggi';if(s===add(t,1))return'Domani';if(s===add(t,-1))return'Ieri';return toD(s).toLocaleDateString('it-IT',{weekday:'short',day:'numeric',month:'short'})};
const long=s=>cap1(toD(s).toLocaleDateString('it-IT',{weekday:'long',day:'numeric',month:'long'}));
const wstart=s=>add(s,-((toD(s).getDay()+6)%7));
const fmin=m=>m<60?m+'m':Math.floor(m/60)+'h'+(m%60?' '+m%60+'m':'');
const okDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)?s:'';
const okTime=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s)?s:'';
function step(s,r){
  if(r==='d')return add(s,1);
  if(r==='wd'){let x=add(s,1);while([0,6].includes(toD(x).getDay()))x=add(x,1);return x}
  if(r==='w')return add(s,7);
  const d=toD(s),day=d.getDate(),n=new Date(d.getFullYear(),d.getMonth()+1,1),last=new Date(n.getFullYear(),n.getMonth()+1,0).getDate();n.setDate(Math.min(day,last));return ymd(n);
}
function nextDate(t){let x=step(t.d||today(),t.r),i=0;while(x<today()&&i++<800)x=step(x,t.r);return x}

/* hygiene: stored values are untrusted */
const okColor=c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c)?c:'#6b6b66';
const cleanArea=a=>a&&typeof a.id==='string'&&a.id&&typeof a.name==='string'?{id:a.id.slice(0,60),name:a.name.slice(0,40),c:okColor(a.c)}:null;
const num=(v,lo,hi,d)=>typeof v==='number'&&isFinite(v)?Math.min(hi,Math.max(lo,Math.round(v))):d;
function norm(o){
  o=o||{};
  return{t:String(o.t||'').slice(0,300),a:String(o.a||'').slice(0,60),d:okDate(o.d),tm:okTime(o.tm),pr:num(o.pr,0,3,o.p?3:0),
    s:['todo','doing','wait'].includes(o.s)?o.s:'todo',wf:String(o.wf||'').slice(0,80),est:num(o.est,0,1440,0),
    r:Object.hasOwn(RECS,o.r)?o.r:'',sub:Array.isArray(o.sub)?o.sub.slice(0,40).map(x=>({x:String((x&&x.x)||'').slice(0,200),k:!!(x&&x.k)})).filter(x=>x.x):[],
    n:String(o.n||'').slice(0,4000),done:!!o.done,dt:o.done&&typeof o.dt==='number'?o.dt:null,c:typeof o.c==='number'?o.c:0};
}
const areaOf=id=>areas.find(x=>x.id===id)||{id:'',name:'Senza area',c:'#6b6b66'};
const gen=()=>'t'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);
// The next occurrence of a recurring task gets an id derived from the completed one,
// so two devices completing the same task create the same row, never two.
function nextId(id){
  let h1=0xdeadbeef,h2=0x41c6ce57;
  for(let i=0;i<id.length;i++){const c=id.charCodeAt(i);h1=Math.imul(h1^c,2654435761);h2=Math.imul(h2^c,1597334677)}
  h1=Math.imul(h1^(h1>>>16),2246822507)^Math.imul(h2^(h2>>>13),3266489909);
  h2=Math.imul(h2^(h2>>>16),2246822507)^Math.imul(h1^(h1>>>13),3266489909);
  return'r'+(h2>>>0).toString(36)+(h1>>>0).toString(36);
}

/* storage: same interface as before, now backed by sync.js */
function putTask(id,obj,quiet){
  if(!ready){toast('Un attimo: sto collegando i dati…');return false}
  const prev=tasks[id];
  if(obj)tasks[id]=obj;else delete tasks[id];
  if(!quiet)render();
  Sync.saveTask(id,obj,prev);
}
function putProfile(){
  fillAreas();render();
  Sync.saveProfile(areas,cap);
}
let rq=0;
function scheduleRender(){if(rq)return;rq=requestAnimationFrame(()=>{rq=0;if(document.body.dataset.state!=='app')return;if($('#dlg').hidden)render();else chrome(view())})}
const hooks={
  load(c){
    areas=DEF.slice();cap=6;tasks={};
    if(c){const a=(c.areas||[]).map(cleanArea).filter(Boolean);if(a.length)areas=a;cap=num(c.cap,1,16,6);for(const k in c.tasks||{})tasks[k]=norm(c.tasks[k])}
    ready=true;fillAreas();
  },
  applyTask(id,obj){if(obj)tasks[id]=norm(obj);else delete tasks[id]},
  applyProfile(p){const a=(Array.isArray(p.areas)?p.areas:[]).map(cleanArea).filter(Boolean);if(a.length)areas=a;cap=num(p.cap,1,16,cap);fillAreas()},
  initProfile(){Sync.saveProfile(areas,cap)},
  snapshot:()=>({areas,cap,tasks}),
  changed:scheduleRender,
  status:(msg,cls)=>setSync(msg,cls),
  notify:msg=>toast(msg),
  needLogin(){showLogin('La sessione è scaduta: accedi di nuovo. Le modifiche non sincronizzate restano su questo dispositivo.')},
};

/* quick-add parsing */
const WD={dom:0,domenica:0,lun:1,'lunedì':1,lunedi:1,mar:2,'martedì':2,martedi:2,mer:3,'mercoledì':3,mercoledi:3,gio:4,'giovedì':4,giovedi:4,ven:5,'venerdì':5,venerdi:5,sab:6,sabato:6};
const RW={giorno:'d',giorni:'d','giorno.':'d',feriali:'wd',settimana:'w',mese:'m'};
function parse(str){
  const r={t:'',a:null,d:null,tm:null,pr:null,est:null,r:null},keep=[],w=str.trim().split(/\s+/).filter(Boolean);
  for(let i=0;i<w.length;i++){
    const l=w[i].toLowerCase(),nx=(w[i+1]||'').toLowerCase();let m;
    if(l==='oggi'){r.d=today();continue}
    if(l==='domani'){r.d=add(today(),1);continue}
    if(l==='dopodomani'){r.d=add(today(),2);continue}
    if(Object.hasOwn(WD,l)){r.d=add(today(),(WD[l]-new Date().getDay()+7)%7);continue}
    if((m=l.match(/^(\d{1,2})\/(\d{1,2})$/))&&+m[2]>=1&&+m[2]<=12&&+m[1]>=1&&+m[1]<=31){const y=new Date().getFullYear();let s=`${y}-${pad(+m[2])}-${pad(+m[1])}`;if(s<today())s=`${y+1}-${pad(+m[2])}-${pad(+m[1])}`;r.d=s;continue}
    if(l==='alle'&&(m=nx.match(/^(\d{1,2})(?:[:.](\d{2}))?$/))&&+m[1]<24){r.tm=`${pad(+m[1])}:${m[2]||'00'}`;i++;continue}
    if((m=l.match(/^(\d{1,2})[:.](\d{2})$/))&&+m[1]<24&&+m[2]<60){r.tm=`${pad(+m[1])}:${m[2]}`;continue}
    if((m=l.match(/^(\d{1,3})(m|min)$/))){r.est=Math.min(1440,+m[1]);continue}
    if((m=l.match(/^(\d{1,2})h(\d{1,2})?$/))){r.est=Math.min(1440,+m[1]*60+(+m[2]||0));continue}
    if(l==='ogni'&&Object.hasOwn(RW,nx)){r.r=RW[nx];i++;continue}
    if(l==='ogni'&&Object.hasOwn(WD,nx)){r.r='w';r.d=add(today(),(WD[nx]-new Date().getDay()+7)%7);i++;continue}
    if(/^!+$/.test(l)){r.pr=3;continue}
    if(l.length>1&&l[0]==='#'){const a=areas.find(x=>x.name.toLowerCase().startsWith(l.slice(1)));if(a){r.a=a.id;continue}}
    keep.push(w[i]);
  }
  r.t=keep.join(' ');return r;
}

/* selection */
const view=()=>{const h=location.hash.slice(1);return VIEWS.some(v=>v[0]===h)?h:'oggi'};
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const sortT=(x,y)=>cmp(x.d||'9999',y.d||'9999')||cmp(x.tm||'99',y.tm||'99')||(y.pr-x.pr)||(x.c-y.c);
const all=()=>Object.entries(tasks).map(([id,t])=>({id,...t}));
function vis(t){
  if(f.area&&t.a!==f.area)return false;
  if(f.pri&&t.pr<3)return false;
  if(f.q){const h=(t.t+' '+t.n+' '+t.wf+' '+t.sub.map(s=>s.x).join(' ')+' '+areaOf(t.a).name).toLowerCase();if(!h.includes(f.q))return false}
  return true;
}
const openAll=()=>all().filter(t=>!t.done);
const open=()=>openAll().filter(vis).sort(sortT);
const isOn=(t,day)=>t.d===day;

/* rendering pieces */
function moveSel(){
  const T=today();let o='<option value="">Sposta…</option>';
  for(let i=0;i<7;i++)o+=`<option value="${i}">${i===0?'Oggi':i===1?'Domani':esc(cap1(toD(add(T,i)).toLocaleDateString('it-IT',{weekday:'long'})))}</option>`;
  return`<select data-act="move" aria-label="Sposta a un giorno">${o}<option value="7">Tra una settimana</option><option value="none">Senza data</option></select>`;
}
function statusSel(t){
  const cur=t.done?'done':t.s;
  return`<select data-act="status" aria-label="Stato">${[['todo','Da fare'],['doing','In corso'],['wait','In attesa'],['done','Fatta']].map(([k,l])=>`<option value="${k}"${k===cur?' selected':''}>${l}</option>`).join('')}</select>`;
}
function row(t,o={}){
  const a=areaOf(t.a),od=t.d&&t.d<today()&&!t.done,m=[];
  m.push(`<span class="ar" style="--c:${okColor(a.c)}">${esc(a.name)}</span>`);
  if(!o.noDate)m.push(`<span class="${od?'od':''}">${esc(fmt(t.d))}${t.tm?' · '+esc(t.tm):''}</span>`);else if(t.tm)m.push(`<span>${esc(t.tm)}</span>`);
  if(t.pr)m.push(`<span class="pr${t.pr}">${PRI[t.pr]}</span>`);
  if(!t.done&&t.s!=='todo'&&!o.noStatus)m.push(`<span class="badge">${ST[t.s]}${t.s==='wait'&&t.wf?' · '+esc(t.wf):''}</span>`);
  if(t.est)m.push(`<span>${fmin(t.est)}</span>`);
  if(t.r)m.push(`<span>↻ ${RECS[t.r]}</span>`);
  if(t.sub.length)m.push(`<span>Checklist ${t.sub.filter(x=>x.k).length}/${t.sub.length}</span>`);
  if(t.n)m.push('<span>Nota</span>');
  return`<li class="task p${t.pr}${t.done?' done':''}" data-id="${esc(t.id)}"${o.drag?' draggable="true"':''}><button type="button" class="chk" data-act="toggle" aria-label="${t.done?'Segna da fare':'Segna come fatta'}"></button><button type="button" class="tx" data-act="edit"><span class="tt">${esc(t.t)}</span><span class="meta">${m.join('')}</span></button>${o.move?moveSel():''}${o.status?statusSel(t):''}</li>`;
}
function load(list){
  const mins=list.reduce((s,t)=>s+t.est,0);if(!mins)return'';
  const capm=cap*60,over=mins>capm;
  return`<div class="load${over?' over':''}"><div class="bar"><i style="width:${Math.min(100,Math.round(mins/capm*100))}%"></i></div><span>${fmin(mins)} su ${cap}h${over?' · oltre la capacità':''}</span></div>`;
}
const sec=(h,list,empty,o={},cls='',extra='')=>`<section class="sec ${cls}"${o.col?` data-col="${o.col}"`:''}><h2>${h}<small>${list.length}</small></h2>${extra}${list.length?`<ul class="list">${list.map(t=>row(t,o)).join('')}</ul>`:`<p class="empty">${empty}</p>`}</section>`;

/* views */
function vOggi(){
  const T=today(),L=open(),late=L.filter(t=>t.d&&t.d<T),now=L.filter(t=>isOn(t,T)),nd=L.filter(t=>!t.d).length;
  const wait=L.filter(t=>t.s==='wait'&&!(t.d&&t.d<=T));
  let h='';
  if(late.length)h+=sec('In ritardo',late,'',{move:true},'late');
  h+=sec(esc(long(T)),now,'Niente in programma per oggi. Aggiungi qui sopra o pianifica dalla vista Settimana.',{noDate:true},'',load(now));
  if(nd)h+=`<a class="more" href="#settimana"><span><b>${nd}</b> ${nd===1?'attività senza data':'attività senza data'} da pianificare</span><span>Pianifica →</span></a>`;
  if(wait.length)h+=sec('In attesa di risposta',wait,'');
  return h;
}
function vSett(){
  const T=today(),L=open();
  let h='<div class="grid">'+sec('Da pianificare',L.filter(t=>!t.d),'Tutto ha una data.',{move:true,noDate:true});
  for(let i=0;i<7;i++){const s=add(T,i),list=L.filter(t=>i===0?(t.d&&t.d<=s):t.d===s);h+=sec(i===0?'Oggi':esc(long(s)),list,i===0?'Giornata libera.':'Libero.',{move:true,noDate:i!==0},'',load(list))}
  const later=L.filter(t=>t.d>add(T,6));
  if(later.length)h+=sec('Più avanti',later,'',{move:true});
  return h+'</div>';
}
function vBacheca(){
  const L=open(),wk=Date.now()-7*864e5,D=all().filter(t=>t.done&&(t.dt||0)>wk&&vis(t)).sort((x,y)=>(y.dt||0)-(x.dt||0));
  const o={status:true,drag:true,noStatus:true};
  return`<div class="board">${sec('Da fare',L.filter(t=>t.s==='todo'),'Vuoto.',{...o,col:'todo'},'col')}${sec('In corso',L.filter(t=>t.s==='doing'),'Niente in corso.',{...o,col:'doing'},'col')}${sec('In attesa',L.filter(t=>t.s==='wait'),'Niente in attesa.',{...o,noStatus:false,col:'wait'},'col')}${sec('Fatte (7 giorni)',D,'Ancora nulla.',{...o,col:'done'},'col')}</div><p class="note">Trascina le schede tra le colonne, oppure usa il menu di stato.</p>`;
}
function vAree(){
  const T=today(),L=open(),A=all(),m30=Date.now()-30*864e5;
  let h='<div class="grid">';
  for(const a of areas){
    const mine=L.filter(t=>t.a===a.id),late=mine.filter(t=>t.d&&t.d<T).length,dn=A.filter(t=>t.a===a.id&&t.done&&(t.dt||0)>m30).length,mins=mine.reduce((s,t)=>s+t.est,0);
    const pct=dn+mine.length?Math.round(dn/(dn+mine.length)*100):0;
    h+=`<section class="sec acard" style="--c:${okColor(a.c)}"><h2>${esc(a.name)}<small>${mine.length} aperte</small></h2><div class="astats"><span${late?' class="od"':''}>${late} in ritardo</span><span>${dn} fatte in 30 giorni</span>${mins?`<span>${fmin(mins)} stimate</span>`:''}</div><div class="bar" style="margin-bottom:10px"><i style="width:${pct}%;background:var(--c)"></i></div>${mine.length?`<ul class="list">${mine.map(t=>row(t)).join('')}</ul>`:'<p class="empty">Nessuna attività aperta.</p>'}</section>`;
  }
  const orphan=L.filter(t=>!areas.some(a=>a.id===t.a));
  if(orphan.length)h+=sec('Senza area',orphan,'');
  return h+'</div>';
}
function vReport(){
  const T=today(),A=all(),D=A.filter(t=>t.done&&t.dt),L=openAll(),ws=wstart(T),dday=t=>ymd(new Date(t.dt));
  const thisW=D.filter(t=>dday(t)>=ws).length,lastW=D.filter(t=>dday(t)>=add(ws,-7)&&dday(t)<ws).length;
  const due=D.filter(t=>t.d&&dday(t)>=add(T,-30)),ontime=due.filter(t=>dday(t)<=t.d).length;
  const estW=D.filter(t=>dday(t)>=ws).reduce((s,t)=>s+t.est,0);
  let h=`<section class="sec"><h2>Andamento</h2><div class="figs"><div><b>${thisW}</b><span>Completate questa settimana</span></div><div><b>${lastW}</b><span>Settimana scorsa</span></div><div><b>${due.length?Math.round(ontime/due.length*100)+'%':'–'}</b><span>Puntualità (30 giorni)</span></div><div><b>${estW?fmin(estW):'–'}</b><span>Tempo stimato completato</span></div><div><b${L.filter(t=>t.d&&t.d<T).length?' class="od"':''}>${L.filter(t=>t.d&&t.d<T).length}</b><span>In ritardo ora</span></div></div></section>`;
  const weeks=[];for(let i=7;i>=0;i--){const s=add(ws,-7*i),e=add(s,7);weeks.push([s,D.filter(t=>dday(t)>=s&&dday(t)<e).length])}
  const mx=Math.max(1,...weeks.map(w=>w[1]));
  h+=`<section class="sec"><h2>Completate per settimana<small>ultime 8</small></h2>${weeks.map(([s,n])=>`<div class="hrow"><span>${s===ws?'Questa':esc(toD(s).toLocaleDateString('it-IT',{day:'numeric',month:'short'}))}</span><div class="bar"><i style="width:${n/mx*100}%"></i></div><b>${n}</b></div>`).join('')}</section>`;
  const m30=Date.now()-30*864e5,rows=areas.map(a=>[a,D.filter(t=>t.a===a.id&&t.dt>m30).length,L.filter(t=>t.a===a.id).length]),mx2=Math.max(1,...rows.map(r=>Math.max(r[1],r[2])));
  h+=`<div class="grid"><section class="sec"><h2>Fatte per area<small>30 giorni</small></h2>${rows.map(([a,n])=>`<div class="hrow" style="--c:${okColor(a.c)}"><span>${esc(a.name)}</span><div class="bar"><i style="width:${n/mx2*100}%"></i></div><b>${n}</b></div>`).join('')}</section><section class="sec"><h2>Aperte per area<small>oggi</small></h2>${rows.map(([a,,n])=>`<div class="hrow" style="--c:${okColor(a.c)}"><span>${esc(a.name)}</span><div class="bar"><i style="width:${n/mx2*100}%"></i></div><b>${n}</b></div>`).join('')}</section></div>`;
  return h;
}
function vArchivio(){
  const D=all().filter(t=>t.done&&vis(t)).sort((x,y)=>(y.dt||0)-(x.dt||0)).slice(0,250),g={};
  for(const t of D){const k=t.dt?ymd(new Date(t.dt)):'—';(g[k]=g[k]||[]).push(t)}
  const old=all().filter(t=>t.done&&t.dt&&t.dt<Date.now()-90*864e5).length;
  let h=Object.keys(g).length?Object.entries(g).map(([k,l])=>sec(k==='—'?'Data sconosciuta':esc(long(k)),l,'')).join(''):'<p class="empty">Ancora nessuna attività completata.</p>';
  if(old)h+=`<div class="mrow"><button type="button" class="btn danger" data-act="purge">${oldArm?`Conferma: elimina ${old} attività`:`Elimina le completate da oltre 90 giorni (${old})`}</button></div>`;
  return h;
}
function vPref(){
  const u=Sync.currentUser(),n=Sync.queued();
  let h=`<section class="sec"><h2>Account</h2><div class="acct"><span>${u&&u.email?'Collegato come <b>'+esc(u.email)+'</b>':'Collegato'}</span></div><div class="mrow" style="margin:0 0 12px"><button type="button" class="btn" data-act="syncnow">Sincronizza ora</button><button type="button" class="btn danger" data-act="logout">${outArm?(n?`Conferma: esci e perdi ${n} modifiche non sincronizzate`:'Conferma uscita'):'Esci da questo dispositivo'}</button></div>${outArm&&n?'<p class="note">Queste modifiche non sono ancora arrivate sul server. Torna online prima di uscire per non perderle.</p>':''}</section>`;
  h+=`<section class="sec"><h2>Capacità giornaliera</h2><p class="note" style="margin-top:0">Serve a segnalare i giorni in cui il tempo stimato supera le ore che hai davvero a disposizione.</p><div class="mrow"><select id="capsel" style="max-width:220px" aria-label="Ore disponibili al giorno">${[2,3,4,5,6,7,8,9,10,12].map(n=>`<option value="${n}"${n===cap?' selected':''}>${n} ore al giorno</option>`).join('')}</select></div><div style="height:10px"></div></section>`;
  h+=`<section class="sec"><h2>Aree</h2>`;
  for(const a of areas)h+=`<div class="mrow"><input data-rename="${esc(a.id)}" value="${esc(a.name)}" aria-label="Nome area" maxlength="40"><div class="sw">${COLORS.map(c=>`<button type="button" data-act="color" data-area="${esc(a.id)}" data-c="${c}" style="--c:${c}" aria-label="Colore" aria-pressed="${c===a.c}"></button>`).join('')}</div><button type="button" class="btn danger" data-act="delarea" data-area="${esc(a.id)}"${areas.length<2?' disabled':''}>${areaArm===a.id?'Conferma':'Elimina'}</button></div>`;
  if(areaArm)h+=`<p class="note">Le attività dell'area eliminata passano a «${esc((areas.find(x=>x.id!==areaArm)||{}).name)}».</p>`;
  h+=`<form class="mrow" id="newarea" style="margin-bottom:12px"><input name="n" placeholder="Nuova area" maxlength="40" aria-label="Nuova area"><button class="btn">Aggiungi area</button></form></section>`;
  h+=`<section class="sec"><h2>Backup ed esportazione</h2><p class="note" style="margin-top:0">Copia un backup completo (JSON) o un elenco per Excel/Numbers (CSV con punto e virgola).</p><div class="mrow"><button type="button" class="btn" data-act="cpjson">Copia backup JSON</button><button type="button" class="btn" data-act="cpcsv">Copia CSV</button></div>
<label style="margin-top:12px">Ripristina da backup: incolla qui il JSON (anche quello della versione precedente)<textarea id="imp" placeholder='{"areas":[…],"tasks":{…}}'>${esc(impText)}</textarea></label><div class="mrow" style="margin-bottom:12px"><button type="button" class="btn" data-act="import">${impArm?'Conferma importazione':'Importa'}</button><span class="note">Le attività con lo stesso identificativo vengono sovrascritte.</span></div></section>`;
  h+=`<section class="sec"><h2>Come funziona</h2><p class="note" style="margin-top:0">Le attività sono salvate nel tuo database Supabase e sincronizzate in tempo reale su tutti i dispositivi in cui hai fatto l'accesso. Sono private: le vedi solo tu. Senza rete puoi continuare a lavorare: le modifiche partono appena torna la connessione.</p><p class="note">Scorciatoie nell'inserimento veloce: <b>oggi</b>, <b>domani</b>, <b>lun…dom</b>, <b>12/12</b>, <b>15:30</b> o <b>alle 15</b>, <b>30m</b> / <b>1h30</b>, <b>ogni settimana</b> / <b>ogni lun</b>, <b>#area</b>, <b>!</b> per priorità alta.</p><p class="note">Tastiera: N nuova attività, / cerca, 1–7 cambia vista, Esc chiude.</p></section>`;
  return h;
}

/* chrome */
function counts(){
  const T=today(),L=openAll(),W=add(T,6);
  return{late:L.filter(t=>t.d&&t.d<T).length,today:L.filter(t=>t.d===T).length,week:L.filter(t=>t.d&&t.d>T&&t.d<=W).length,nd:L.filter(t=>!t.d).length,doing:L.filter(t=>t.s==='doing').length,open:L.length};
}
function chrome(v){
  const c=counts(),T=today();
  $('#kpis').innerHTML=[['In ritardo',c.late,'oggi',1],['Oggi',c.today,'oggi'],['In settimana',c.week,'settimana'],['Senza data',c.nd,'settimana']].map(([l,n,to,hot])=>`<button type="button" class="kpi${hot&&n?' hot':''}" data-act="go" data-to="${to}"><b>${n}</b><span>${l}</span></button>`).join('');
  const cnt={oggi:c.late+c.today,settimana:c.week,bacheca:c.doing,aree:c.open};
  $('#nav').innerHTML=VIEWS.map(([k,l])=>`<a href="#${k}"${k===v?' aria-current="page"':''}>${l}<span>${cnt[k]||''}</span></a>`).join('');
  $('#tabs').innerHTML=VIEWS.map(([k,l])=>`<a href="#${k}"${k===v?' aria-current="page"':''}>${l}</a>`).join('');
  const L=openAll();
  $('#alist').innerHTML=areas.map(a=>`<button type="button" data-act="farea" data-area="${esc(a.id)}" aria-pressed="${f.area===a.id}"><span class="nm"><i class="sq" style="--c:${okColor(a.c)}"></i>${esc(a.name)}</span><span class="n">${L.filter(t=>t.a===a.id).length}</span></button>`).join('');
  $('#vt').textContent=VIEWS.find(x=>x[0]===v)[1];
  $('#vd').textContent=long(T);
  const showF=!['preferenze','report'].includes(v);
  $('#fbar').hidden=!showF;
  if(showF)$('#fbar').innerHTML=`<span>Filtri</span>${areas.map(a=>`<button type="button" class="chip" data-act="farea" data-area="${esc(a.id)}" aria-pressed="${f.area===a.id}"><i class="sq" style="--c:${okColor(a.c)}"></i>${esc(a.name)}</button>`).join('')}<button type="button" class="chip" data-act="fpri" aria-pressed="${f.pri}">Solo priorità alta</button>${f.area||f.pri||f.q?'<button type="button" class="chip" data-act="fclear">Azzera filtri</button>':''}`;
  $('#add').hidden=['report','preferenze','archivio'].includes(v);
}
function render(){
  const v=view();chrome(v);
  const ae=document.activeElement,keep=ae&&ae.id==='imp'?{v:ae.value,s:ae.selectionStart,e:ae.selectionEnd}:null;
  $('#v').innerHTML={oggi:vOggi,settimana:vSett,bacheca:vBacheca,aree:vAree,report:vReport,archivio:vArchivio,preferenze:vPref}[v]();
  if(keep&&$('#imp')){const t=$('#imp');t.value=keep.v;t.focus();try{t.setSelectionRange(keep.s,keep.e)}catch(e){}}
  hint();
}
function fillAreas(){
  const o=areas.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join(''),keep=$('#qa').value;
  $('#qa').innerHTML=o;if(areas.some(a=>a.id===keep))$('#qa').value=keep;
}

/* toast */
let tt=null;
function toast(msg,undo){
  const el=$('#toast');el.querySelector('span').textContent=msg;const b=el.querySelector('button');
  b.hidden=!undo;b.onclick=()=>{el.hidden=true;undo&&undo()};el.hidden=false;clearTimeout(tt);tt=setTimeout(()=>el.hidden=true,5500);
}

/* actions */
function complete(id){
  const t=tasks[id];if(!t)return;const prev={...t};let nid=null,nt=null;
  if(t.done){putTask(id,{...t,done:false,dt:null});return}
  if(t.r){
    const cand=nextId(id);
    if(tasks[cand])nt=tasks[cand];               // already created (e.g. on another device): reuse it
    else{nid=cand;nt={...t,d:nextDate(t),done:false,dt:null,c:Date.now(),s:'todo',sub:t.sub.map(x=>({...x,k:false}))};putTask(nid,nt,true)}
  }
  putTask(id,{...t,done:true,dt:Date.now()});
  toast(nt?`Fatta · prossima: ${fmt(nt.d)}`:'Fatta: '+t.t,()=>{putTask(id,prev,!!nid);if(nid)putTask(nid,null)});
}
function setStatus(id,s){
  const t=tasks[id];if(!t)return;
  if(s==='done'){if(!t.done)complete(id);return}
  putTask(id,{...t,s,done:false,dt:null});
}
function setDay(id,v){const t=tasks[id];if(!t||v==='')return;putTask(id,{...t,d:v==='none'?'':add(today(),+v)})}
function fillSelects(){
  $('#ea').innerHTML=areas.map(a=>`<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
  $('#ee').innerHTML=EST.map(m=>`<option value="${m}">${m?fmin(m):'Nessuna stima'}</option>`).join('');
  $('#er').innerHTML=Object.entries(REC).map(([k,l])=>`<option value="${k}">${l}</option>`).join('');
}
function drawSub(){
  $('#esub').innerHTML=esub.map((s,i)=>`<li><input type="checkbox" data-si="${i}" aria-label="Fatto"${s.k?' checked':''}><input type="text" data-sx="${i}" value="${esc(s.x)}" maxlength="200" aria-label="Passaggio"><button type="button" class="btn x" data-sd="${i}" aria-label="Rimuovi">×</button></li>`).join('');
}
function openEdit(id,draft){
  fillSelects();delArm=false;$('#edel').textContent='Elimina';
  let t;
  if(id){t=tasks[id];if(!t)return;editId=id;editNew=false}else{t=draft;editId=null;editNew=true}
  $('#eh').textContent=editNew?'Nuova attività':'Modifica attività';
  $('#edel').hidden=$('#edup').hidden=editNew;
  if(!areas.some(a=>a.id===t.a))$('#ea').insertAdjacentHTML('beforeend','<option value="">Senza area</option>');
  $('#et').value=t.t;$('#ea').value=areas.some(a=>a.id===t.a)?t.a:'';$('#es').value=t.s;$('#ep').value=t.pr;$('#ed').value=t.d;$('#etm').value=t.tm;
  if(!EST.includes(t.est))$('#ee').insertAdjacentHTML('beforeend',`<option value="${t.est}">${fmin(t.est)}</option>`);
  $('#ee').value=t.est;$('#er').value=t.r;$('#ewf').value=t.wf;$('#en').value=t.n;$('#ewfl').hidden=t.s!=='wait';
  esub=t.sub.map(x=>({...x}));drawSub();$('#esubn').value='';
  $('#dlg').hidden=false;setTimeout(()=>$('#et').focus(),30);
}
const closeEdit=()=>{$('#dlg').hidden=true;editId=null;editNew=false;scheduleRender()};
function readEdit(base){
  syncSub();
  return{...base,t:$('#et').value.trim().slice(0,300),a:$('#ea').value,s:$('#es').value,pr:+$('#ep').value,d:okDate($('#ed').value),tm:okTime($('#etm').value),est:+$('#ee').value||0,r:Object.hasOwn(RECS,$('#er').value)?$('#er').value:'',wf:$('#ewf').value.trim().slice(0,80),sub:esub.filter(s=>s.x.trim()).slice(0,40),n:$('#en').value.slice(0,4000)};
}
function syncSub(){$$('#esub [data-sx]').forEach(i=>{const s=esub[+i.dataset.sx];if(s)s.x=i.value.slice(0,200)})}
function delArea(id){
  if(areas.length<2)return;
  if(areaArm!==id){areaArm=id;render();return}
  const to=areas.find(x=>x.id!==id).id;areaArm=null;
  for(const[k,t]of Object.entries(tasks))if(t.a===id)putTask(k,{...t,a:to},true);
  areas=areas.filter(x=>x.id!==id);if(f.area===id)f.area='';putProfile();
}
function hint(){
  const v=$('#q').value.trim();
  if(!v){$('#hint').textContent='Scrivi in linguaggio naturale: domani, ven, 12/12, alle 15, 30m, ogni settimana, #area, !';return}
  const r=parse(v),d=r.d!==null?r.d:($('#qd').value||(view()==='oggi'?today():'')),pr=r.pr!==null?r.pr:+$('#qp').value,p=[fmt(d)+(r.tm?' '+r.tm:''),areaOf(r.a||$('#qa').value).name];
  if(pr)p.push('priorità '+PRI[pr].toLowerCase());if(r.est)p.push(fmin(r.est));if(r.r)p.push('↻ '+RECS[r.r].toLowerCase());
  $('#hint').textContent='→ '+p.join(' · ');
}
function quickDraft(){
  const r=parse($('#q').value),d=r.d!==null?r.d:($('#qd').value||(view()==='oggi'?today():''));
  return norm({t:r.t.trim(),a:r.a||$('#qa').value,d,tm:r.tm||'',pr:r.pr!==null?r.pr:+$('#qp').value,est:r.est||0,r:r.r||'',s:'todo',c:Date.now()});
}
const csvq=s=>'"'+String(s??'').replace(/"/g,'""')+'"';
function exportJSON(){return JSON.stringify({app:'agenda',v:2,esportato:new Date().toISOString(),cap,areas,tasks},null,1)}
function exportCSV(){
  const H=['Titolo','Area','Stato','Priorità','Data','Ora','Stima (min)','Ripetizione','Checklist','Completata il','Note'];
  const rows=all().sort(sortT).map(t=>[t.t,areaOf(t.a).name,t.done?'Fatta':ST[t.s],PRI[t.pr],t.d,t.tm,t.est||'',t.r?RECS[t.r]:'',t.sub.map(s=>(s.k?'[x] ':'[ ] ')+s.x).join(' | '),t.dt?ymd(new Date(t.dt)):'',t.n]);
  return[H,...rows].map(r=>r.map(csvq).join(';')).join('\n');
}
function copyText(text){
  const done=()=>toast('Copiato negli appunti');
  try{navigator.clipboard.writeText(text).then(done,()=>fallback(text))}catch(e){fallback(text)}
}
function fallback(text){const ta=$('#imp');if(ta){ta.value=text;ta.focus();ta.select()}toast('Copia manualmente dal riquadro selezionato')}
async function doImport(){
  let j;try{j=JSON.parse($('#imp').value)}catch(e){toast('Il testo non è un JSON valido');return}
  const src=j&&j.tasks&&typeof j.tasks==='object'?j.tasks:null;if(!src){toast('Nessuna attività trovata nel backup');return}
  const ids=Object.keys(src).filter(k=>/^[A-Za-z0-9_\-.~:@+]{1,120}$/.test(k)&&k!=='.'&&k!=='..').slice(0,5000);
  const a=(j.areas||[]).map(cleanArea).filter(Boolean);
  if(a.length){for(const x of a)if(!areas.some(y=>y.id===x.id))areas.push(x)}
  if(typeof j.cap==='number')cap=num(j.cap,1,16,cap);
  impArm=false;impText='';
  const entries=ids.map(k=>[k,norm(src[k])]);
  for(const[k,t]of entries)tasks[k]=t;
  putProfile();
  toast(`Importazione di ${entries.length} attività in corso…`);
  const r=await Sync.importTasks(entries);
  if(!r.left)toast(`Importate ${entries.length} attività`);
  else if(!navigator.onLine)toast(`Importate ${entries.length} attività: verranno caricate quando torni online`);
  else toast(`Caricate ${entries.length-r.left} attività su ${entries.length}: riprovo da solo, oppure Sincronizza ora`);
}

/* events */
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-act]');if(!b)return;
  const act=b.dataset.act,li=b.closest('[data-id]'),id=li&&li.dataset.id;
  if(act==='toggle')complete(id);
  else if(act==='edit')openEdit(id);
  else if(act==='go')location.hash=b.dataset.to;
  else if(act==='farea'){f.area=f.area===b.dataset.area?'':b.dataset.area;render()}
  else if(act==='fpri'){f.pri=!f.pri;render()}
  else if(act==='fclear'){f={q:'',area:'',pri:false};$('#search').value='';render()}
  else if(act==='delarea')delArea(b.dataset.area);
  else if(act==='color'){areas=areas.map(x=>x.id===b.dataset.area?{...x,c:okColor(b.dataset.c)}:x);putProfile()}
  else if(act==='purge'){if(!oldArm){oldArm=true;render();return}oldArm=false;const lim=Date.now()-90*864e5;for(const[k,t]of Object.entries(tasks))if(t.done&&t.dt&&t.dt<lim)putTask(k,null,true);render();toast('Archivio ripulito')}
  else if(act==='cpjson')copyText(exportJSON());
  else if(act==='cpcsv')copyText(exportCSV());
  else if(act==='import'){impText=$('#imp').value;if(!impText.trim()){toast('Incolla prima il backup');return}if(!impArm){impArm=true;render();return}doImport()}
  else if(act==='syncnow'){Sync.syncNow();toast('Sincronizzazione avviata')}
  else if(act==='logout'){if(!outArm){outArm=true;render();return}outArm=false;logout()}
});
document.addEventListener('change',e=>{
  const s=e.target;
  if(s.matches('select[data-act=move]'))setDay(s.closest('[data-id]').dataset.id,s.value);
  else if(s.matches('select[data-act=status]'))setStatus(s.closest('[data-id]').dataset.id,s.value);
  else if(s.matches('input[data-rename]')){const n=s.value.trim().slice(0,40);if(n){areas=areas.map(x=>x.id===s.dataset.rename?{...x,name:n}:x);putProfile()}else render()}
  else if(s.id==='capsel'){cap=num(+s.value,1,16,6);putProfile()}
  else if(s.id==='es')$('#ewfl').hidden=s.value!=='wait';
  else if(s.matches('#esub [data-si]')){const x=esub[+s.dataset.si];if(x)x.k=s.checked}
});
document.addEventListener('submit',e=>{
  if(e.target.id!=='newarea')return;e.preventDefault();
  const n=e.target.n.value.trim().slice(0,40);if(!n)return;
  const id=(n.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,30)||'area')+'-'+Math.random().toString(36).slice(2,6);
  areas=[...areas,{id,name:n,c:COLORS[areas.length%COLORS.length]}];putProfile();
});
/* drag and drop on the board */
document.addEventListener('dragstart',e=>{const li=e.target.closest&&e.target.closest('li[draggable=true]');if(li){e.dataTransfer.setData('text/plain',li.dataset.id);e.dataTransfer.effectAllowed='move'}});
document.addEventListener('dragover',e=>{const c=e.target.closest&&e.target.closest('[data-col]');if(c){e.preventDefault();$$('[data-col].over').forEach(x=>x!==c&&x.classList.remove('over'));c.classList.add('over')}});
document.addEventListener('dragleave',e=>{const c=e.target.closest&&e.target.closest('[data-col]');if(c&&!c.contains(e.relatedTarget))c.classList.remove('over')});
document.addEventListener('drop',e=>{const c=e.target.closest&&e.target.closest('[data-col]');if(!c)return;e.preventDefault();c.classList.remove('over');const id=e.dataTransfer.getData('text/plain');if(id&&tasks[id])setStatus(id,c.dataset.col)});

$('#add').addEventListener('submit',e=>{
  e.preventDefault();const t=quickDraft();if(!t.t){$('#q').focus();return}
  if(putTask(gen(),t)===false)return;
  $('#q').value='';$('#qd').value='';$('#qp').value='0';hint();$('#q').focus();
});
$('#qmore').addEventListener('click',()=>{const d=quickDraft();openEdit(null,d)});
$('#q').addEventListener('input',hint);['#qa','#qd','#qp'].forEach(s=>$(s).addEventListener('change',hint));
$('#search').addEventListener('input',e=>{f.q=e.target.value.trim().toLowerCase();render()});
$('#esubadd').addEventListener('click',()=>{const v=$('#esubn').value.trim();if(!v)return;syncSub();esub.push({x:v.slice(0,200),k:false});drawSub();$('#esubn').value='';$('#esubn').focus()});
$('#esubn').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('#esubadd').click()}});
$('#esub').addEventListener('click',e=>{const b=e.target.closest('[data-sd]');if(b){syncSub();esub.splice(+b.dataset.sd,1);drawSub()}});
$('#ef').addEventListener('submit',e=>{
  e.preventDefault();
  if(editNew){const t=readEdit(norm({c:Date.now()}));if(!t.t)return;if(putTask(gen(),t)===false)return;$('#q').value='';hint();closeEdit();return}
  const t=tasks[editId];if(!t)return closeEdit();const n=readEdit(t);if(!n.t)return;
  if(n.s!=='wait')n.wf='';
  putTask(editId,n);closeEdit();
});
$('#edel').addEventListener('click',()=>{
  if(!delArm){delArm=true;$('#edel').textContent='Conferma eliminazione';return}
  const id=editId,prev=tasks[id];closeEdit();putTask(id,null);toast('Attività eliminata',()=>putTask(id,prev));
});
$('#edup').addEventListener('click',()=>{const t=tasks[editId];if(!t)return;const n=readEdit(t);const id=gen();closeEdit();putTask(id,{...n,t:n.t+' (copia)',done:false,dt:null,c:Date.now()});toast('Attività duplicata',()=>putTask(id,null))});
$('#eclose').addEventListener('click',closeEdit);
$('#dlg').addEventListener('click',e=>{if(e.target.id==='dlg')closeEdit()});
document.addEventListener('keydown',e=>{
  if(document.body.dataset.state!=='app')return;
  if(e.key==='Escape'&&!$('#dlg').hidden){closeEdit();return}
  const tag=(e.target.tagName||'').toLowerCase();
  if(['input','textarea','select'].includes(tag)||e.metaKey||e.ctrlKey||e.altKey||!$('#dlg').hidden)return;
  if(e.key==='n'||e.key==='N'){if($('#add').hidden)location.hash='oggi';e.preventDefault();setTimeout(()=>$('#q').focus(),0)}
  else if(e.key==='/'){e.preventDefault();$('#search').focus()}
  else if(/^[1-7]$/.test(e.key)){location.hash=VIEWS[+e.key-1][0]}
});
addEventListener('hashchange',()=>{areaArm=null;oldArm=false;impArm=false;outArm=false;if(document.body.dataset.state==='app')render();scrollTo(0,0)});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&document.body.dataset.state==='app')render()});
function setSync(msg,cls){const s=$('#sync');s.className='sync '+(cls||'');s.querySelector('span').textContent=msg}

/* sign-in screen (email + 6-digit code: works inside the installed iPhone app) */
let loginEmail='';
function loginStage(codeStep){
  $('#lemail-l').hidden=codeStep;$('#lcode-l').hidden=!codeStep;$('#lback').hidden=!codeStep;
  $('#lgo').textContent=codeStep?'Entra':'Invia codice';
  $('#lmsg').textContent=codeStep?`Ho inviato un codice a ${loginEmail}. Scrivilo qui sotto: lo trovi nella mail «Agenda» (guarda anche nello spam).`:'Ti mando un codice via email. Niente password.';
  setTimeout(()=>(codeStep?$('#lcode'):$('#lemail')).focus(),30);
}
function showLogin(msg){
  ready=false;closeEditSilently();
  document.body.dataset.state='login';
  loginEmail='';$('#lcode').value='';loginStage(false);
  $('#lerr').textContent=msg||'';
}
function closeEditSilently(){$('#dlg').hidden=true;editId=null;editNew=false}
function showApp(){ready=true;document.body.dataset.state='app';fillAreas();render()}
function authMsg(x){
  const m=String((x&&x.message)||''),c=String((x&&x.code)||''),s=x&&x.status;
  if(!navigator.onLine||/fetch|network|load failed/i.test(m))return'Nessuna connessione: per accedere serve internet.';
  if(s===429||/rate|too many|security purposes/i.test(m+c))return'Troppe richieste ravvicinate: aspetta un minuto e riprova.';
  if(/otp_expired|expired|invalid|token/i.test(m+c))return'Codice non valido o scaduto. Ricontrollalo o fatti mandare un nuovo codice.';
  if(/signup|not allowed/i.test(m+c))return'Questa email non è abilitata ad accedere.';
  return'Accesso non riuscito: '+(m||'errore sconosciuto');
}
$('#lform').addEventListener('submit',async e=>{
  e.preventDefault();
  const err=$('#lerr'),btn=$('#lgo');err.textContent='';
  if(btn.disabled)return;
  try{
    if(!loginEmail){
      const em=$('#lemail').value.trim().toLowerCase();
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)){err.textContent='Scrivi un indirizzo email valido.';return}
      btn.disabled=true;btn.textContent='Invio…';
      await Sync.sendCode(em);loginEmail=em;loginStage(true);
    }else{
      const code=$('#lcode').value.replace(/\D/g,'');
      if(code.length<6){err.textContent='Il codice ha almeno 6 cifre.';return}
      btn.disabled=true;btn.textContent='Verifica…';
      await Sync.verifyCode(loginEmail,code);
      $('#lcode').value='';showApp();
    }
  }catch(x){err.textContent=authMsg(x);loginStage(!!loginEmail)}
  finally{btn.disabled=false;if(document.body.dataset.state==='login')$('#lgo').textContent=loginEmail?'Entra':'Invia codice'}
});
$('#lback').addEventListener('click',()=>{loginEmail='';$('#lcode').value='';$('#lerr').textContent='';loginStage(false)});
async function logout(){await Sync.signOut();areas=DEF.slice();cap=6;tasks={};f={q:'',area:'',pri:false};$('#search').value='';location.hash='';showLogin('Sei uscito da questo dispositivo.')}

/* start */
if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(e=>console.warn('Agenda: service worker non registrato',e&&e.message)));
(async()=>{
  let cfg=null;
  try{cfg=await import('./config.js')}catch(e){cfg=null}
  if(!cfg||!cfg.SUPABASE_URL||!cfg.SUPABASE_KEY||/YOUR-|TUO-/.test(cfg.SUPABASE_URL+cfg.SUPABASE_KEY)){
    showLogin('Configurazione mancante: copia config.example.js in config.js e inserisci URL e chiave del tuo progetto Supabase (vedi README).');
    $('#lgo').disabled=true;return;
  }
  let u=null;
  try{u=await Sync.init(cfg,hooks)}catch(e){console.warn('Agenda: avvio non riuscito',e&&e.message)}
  if(u)showApp();else showLogin();
})();
