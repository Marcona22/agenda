// app.js — Agenda UI. Views, quick-add parser, actions and backup are the
// original single-file app, unchanged; storage now goes through sync.js.
import * as Sync from './sync.js';
import {pad,ymd,toD,add,wstart,step,nextWork,okDate,okTime,num,toMin,hhmm,cleanWh,plan,firstFit,moveTo,reviewQueue,skipDate,parse as parseCore,DEF_APP,DEF_TASK,nextDate,nextId,series} from './plan.js';
import {addMonth,okMonth,monthGrid,ghosts,monthIndex,dayInfo,cellOrder,readDrop,dropPatch,undoPatch,seriesNote,verdict} from './cal.js';
import {initDnd,dragging,cancelDrag} from './dnd.js';

const $=s=>document.querySelector(s),$$=s=>document.querySelectorAll(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COLORS=['#4062bb','#e4572e','#2a9d8f','#e9a03b','#7b5ea7','#c44569','#6b6b66','#1f7a8c'];
const DEF=[{id:'lavoro',name:'Lavoro',c:COLORS[0]},{id:'personale',name:'Personale',c:COLORS[1]},{id:'casa',name:'Casa',c:COLORS[2]}];
const PRI=['Nessuna','Bassa','Media','Alta'],ST={todo:'Da fare',doing:'In corso',wait:'In attesa'};
const REC={'':'Non si ripete',d:'Ogni giorno',wd:'Giorni feriali',w:'Ogni settimana',m:'Ogni mese'},RECS={d:'Giornaliera',wd:'Feriali',w:'Settimanale',m:'Mensile'};
const EST=[0,10,15,30,45,60,90,120,180,240,360,480];
const VIEWS=[['oggi','Oggi'],['settimana','Settimana'],['mese','Mese'],['bacheca','Bacheca'],['aree','Aree'],['report','Report'],['archivio','Archivio'],['preferenze','Preferenze']];
const KIND={'':'Attività',app:'Appuntamento'};
let areas=DEF.slice(),cap=6,tasks={},ready=false;
let f={q:'',area:'',pri:false},editId=null,editNew=false,esub=[],delArm=false,areaArm=null,oldArm=false,impArm=false,impText='',outArm=false;
let wh=cleanWh(),rv=null,tickKey='',rvFocus=false;
// Month view and calendar feed: state only in memory (never in the URL, the DB or localStorage).
let cal={m:'',sel:'',flash:''},calFocus='',feed={st:'idle',tok:'',todos:false,msg:''},feedArm='';
const calInit=()=>{if(!okMonth(cal.m)){const T=today();cal.m=T.slice(0,7);cal.sel=T}};
const defDay=()=>view()==='oggi'?today():view()==='mese'&&cal.sel>=today()?cal.sel:'';

/* dates (pad, ymd, toD, add, wstart, step come from plan.js) */
const today=()=>ymd(new Date());
const cap1=s=>s.charAt(0).toUpperCase()+s.slice(1);
const fmt=s=>{if(!s)return'Senza data';const t=today();if(s===t)return'Oggi';if(s===add(t,1))return'Domani';if(s===add(t,-1))return'Ieri';return toD(s).toLocaleDateString('it-IT',{weekday:'short',day:'numeric',month:'short'})};
const fmtl=s=>{const x=fmt(s);return/^(Oggi|Domani|Ieri)$/.test(x)?x.toLowerCase():x};
const long=s=>cap1(toD(s).toLocaleDateString('it-IT',{weekday:'long',day:'numeric',month:'long'}));
const fmin=m=>m<60?m+'m':Math.floor(m/60)+'h'+(m%60?' '+m%60+'m':'');

/* day plan */
const nowMin=()=>{const d=new Date();return d.getHours()*60+d.getMinutes()};
const popts=()=>({wh,cap,today:today(),nowMin:nowMin()});
const dayPlan=d=>plan(d,all(),popts());
const lsGet=k=>{try{return localStorage.getItem(k)}catch(e){return null}},lsSet=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}};
const tKey=()=>today()+'|'+Math.ceil(nowMin()/5);
const durOf=t=>t.est>0?t.est:(t.k==='app'?DEF_APP:DEF_TASK);
let omode=lsGet('agenda:oggi-vista')==='plan'?'plan':'list';
// Header tools and «Altro» menu: only in memory.
let ui={search:false,filt:false,more:false};
const NMAIN=5;   // Oggi, Settimana, Mese, Bacheca, Aree in the tabs; the rest under «Altro»

/* hygiene: stored values are untrusted */
const okColor=c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c)?c:'#6b6b66';
const cleanArea=a=>a&&typeof a.id==='string'&&a.id&&typeof a.name==='string'?{id:a.id.slice(0,60),name:a.name.slice(0,40),c:okColor(a.c)}:null;
function norm(o){
  o=o||{};
  return{t:String(o.t||'').slice(0,300),a:String(o.a||'').slice(0,60),d:okDate(o.d),tm:okTime(o.tm),pr:num(o.pr,0,3,o.p?3:0),
    s:['todo','doing','wait'].includes(o.s)?o.s:'todo',wf:String(o.wf||'').slice(0,80),est:num(o.est,0,1440,0),
    r:Object.hasOwn(RECS,o.r)?o.r:'',sub:Array.isArray(o.sub)?o.sub.slice(0,40).map(x=>({x:String((x&&x.x)||'').slice(0,200),k:!!(x&&x.k)})).filter(x=>x.x):[],
    n:String(o.n||'').slice(0,4000),k:o.k==='app'?'app':'',done:!!o.done,dt:o.done&&typeof o.dt==='number'?o.dt:null,c:typeof o.c==='number'?o.c:0};
}
const areaOf=id=>areas.find(x=>x.id===id)||{id:'',name:'Senza area',c:'#6b6b66'};
const gen=()=>'t'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);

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
  Sync.saveProfile(areas,cap,wh);
}
let rq=0,deferRender=false;
const fieldFocus=()=>{const ae=document.activeElement;return!!ae&&$('#v').contains(ae)&&/^(SELECT|INPUT|TEXTAREA)$/.test(ae.tagName)};
// Background renders (Realtime, echo of our own writes, return to the app) never replace a field
// or a ⋯ menu that has the focus: only the chrome is updated, the view follows when it is left.
function scheduleRender(){if(rq)return;rq=requestAnimationFrame(()=>{rq=0;if(document.body.dataset.state!=='app')return;if(!$('#dlg').hidden||fieldFocus()||dragging()){chrome(view());deferRender=$('#dlg').hidden;return}render()})}
const hooks={
  load(c){
    areas=DEF.slice();cap=6;tasks={};wh=cleanWh();
    cal={m:'',sel:'',flash:''};feed={st:'idle',tok:'',todos:false,msg:''};feedArm='';   // per-user memory: another account may sign in after an expired session
    if(c){const a=(c.areas||[]).map(cleanArea).filter(Boolean);if(a.length)areas=a;cap=num(c.cap,1,16,6);wh=cleanWh(c&&c.wh);for(const k in c.tasks||{})tasks[k]=norm(c.tasks[k])}
    ready=true;fillAreas();
  },
  applyTask(id,obj){if(obj)tasks[id]=norm(obj);else delete tasks[id]},
  applyProfile(p){const a=(Array.isArray(p.areas)?p.areas:[]).map(cleanArea).filter(Boolean);if(a.length)areas=a;cap=num(p.cap,1,16,cap);if(p.wh)wh=cleanWh(p.wh);fillAreas()},
  initProfile(){Sync.saveProfile(areas,cap,wh)},
  snapshot:()=>({areas,cap,wh,tasks}),
  changed:scheduleRender,
  status:(msg,cls)=>setSync(msg,cls),
  notify:msg=>toast(msg),
  needLogin(){showLogin('La sessione è scaduta: accedi di nuovo. Le modifiche non sincronizzate restano su questo dispositivo.')},
};

/* quick-add parsing (grammar in plan.js) */
const parse=s=>parseCore(s,{areas,now:new Date()});

/* selection */
const view=()=>{const h=location.hash.slice(1);return h==='pianifica'||VIEWS.some(v=>v[0]===h)?h:'oggi'};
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
  return`<select data-act="move" aria-label="Sposta a un giorno">${o}<option value="7">Tra una settimana</option><option value="pick">Scegli una data…</option><option value="none">Senza data</option></select>`;
}
function statusSel(t){
  const cur=t.done?'done':t.s;
  return`<select data-act="status" aria-label="Stato">${[['todo','Da fare'],['doing','In corso'],['wait','In attesa'],['done','Fatta']].map(([k,l])=>`<option value="${k}"${k===cur?' selected':''}>${l}</option>`).join('')}</select>`;
}
function row(t,o={}){
  const a=areaOf(t.a),od=t.d&&t.d<today()&&!t.done,m=[];
  m.push(`<span class="ar" style="--c:${okColor(a.c)}">${esc(a.name)}</span>`);
  if(!o.noDate)m.push(`<span class="${od?'od':''}">${esc(fmt(t.d))}${t.tm?' · '+esc(t.tm):''}</span>`);else if(t.tm)m.push(`<span>${esc(t.tm)}</span>`);
  if(t.k==='app')m.push('<span>Appuntamento</span>');
  if(o.why)m.push(`<span class="od why">${esc(o.why)}</span>`);
  if(t.pr)m.push(`<span class="pr${t.pr}">${PRI[t.pr]}</span>`);
  if(!t.done&&t.s!=='todo'&&!o.noStatus)m.push(`<span class="badge">${ST[t.s]}${t.s==='wait'&&t.wf?' · '+esc(t.wf):''}</span>`);
  if(t.est)m.push(`<span>${fmin(t.est)}</span>`);
  if(t.r)m.push(`<span>↻ ${RECS[t.r]}</span>`);
  if(t.sub.length)m.push(`<span>Checklist ${t.sub.filter(x=>x.k).length}/${t.sub.length}</span>`);
  if(t.n)m.push('<span>Nota</span>');
  return`<li class="task p${t.pr}${t.done?' done':''}" data-id="${esc(t.id)}"${o.drag?' draggable="true"':''}${o.dnd&&!t.done?' data-drag':''}><button type="button" class="chk" data-act="toggle" aria-label="${t.done?'Segna da fare':'Segna come fatta'}"></button><button type="button" class="tx" data-act="edit"><span class="tt">${esc(t.t)}</span><span class="meta">${m.join('')}</span></button>${o.next?`<button type="button" class="btn nx" data-act="pnext" data-d="${esc(o.next)}" aria-label="Sposta a ${esc(fmt(o.next))}">→ ${esc(fmt(o.next))}</button>`:''}${o.pm||''}${o.move?moveSel():''}${o.status?statusSel(t):''}</li>`;
}
function load(list){
  const mins=list.reduce((s,t)=>s+t.est,0);if(!mins)return'';
  const capm=cap*60,over=mins>capm;
  return`<div class="load${over?' over':''}"><div class="bar"><i style="width:${Math.min(100,Math.round(mins/capm*100))}%"></i></div><span>${fmin(mins)} su ${cap}h${over?' · oltre la capacità':''}</span></div>`;
}
const sec=(h,list,empty,o={},cls='',extra='')=>`<section class="sec ${cls}"${o.col?` data-col="${o.col}"`:''}${o.drop?` data-drop="${esc(o.drop)}"`:''}><h2${o.hid?` id="${o.hid}" tabindex="-1"`:''}>${h}<small>${list.length}</small></h2>${extra}${list.length?`<ul class="list">${list.map(t=>row(t,o)).join('')}</ul>`:`<p class="empty">${empty}</p>`}</section>`;

/* day plan pieces: every value from the DB goes through esc(); only okColor() reaches a style */
const nonCi=n=>`${n} non ci ${n===1?'sta':'stanno'}`;
function planBar(p,compact){
  const s=p.stats,n=p.over.length;let txt;
  if(compact){if(!s.planned&&!n)return'';txt=`${fmin(s.planned)} su ${fmin(s.budget)}`+(n?' · '+nonCi(n):'')}
  else if(s.ended)txt='Orario di lavoro finito';
  else if(!s.budget&&!n)txt=p.isToday?'Nessuno spazio libero oggi':'Nessuno spazio libero in questo giorno';
  else txt=`Pianificate ${fmin(s.planned)} su ${fmin(s.budget)} disponibili`+(n?` · ${nonCi(n)} (${fmin(s.overflow)})`:'');
  const pct=s.budget?Math.min(100,Math.round(s.planned/s.budget*100)):0;
  return`<div class="load${n?' over':''}"><div class="bar"><i style="width:${pct}%"></i></div><span>${esc(txt)}</span></div>`;
}
// day: the day of the plan the menu belongs to (today, or the day open in the month view).
function pmenu(t,ctx,b,day=today()){
  const T=today(),tom=add(T,1),wk=add(wstart(T),7),o=[['','⋯']],nd=add(day,1);
  const d1=day===T?['d1','Rimanda a domani']:[`next:${nd}`,`Giorno dopo · ${fmt(nd)}`];
  if(ctx==='task'){
    o.push([`fix:${day}@${b.s}`,`Fissa alle ${hhmm(b.s)}`],d1);
    const nx=firstFit(t,T,all(),popts());
    if(nx&&nx!==tom&&nx!==nd)o.push([`next:${nx}`,`Primo giorno libero · ${fmt(nx)}`]);
    o.push(['week',`Settimana prossima · ${fmtl(wk)}`]);
    if(!t.r)o.push(['none','Togli la data']);
  }else if(ctx==='fix')o.push(['untime',"Sblocca l'orario"],d1,['edit','Modifica…']);
  else if(ctx==='app')o.push(['edit','Cambia data e ora…'],day===T?['d1','Rimanda a domani, stessa ora']:[`next:${nd}`,`Giorno dopo, stessa ora · ${fmt(nd)}`]);
  else{o.push(d1,['week',`Settimana prossima · ${fmtl(wk)}`]);if(!t.r)o.push(['none','Togli la data']);o.push(['edit','Modifica…'])}
  return`<select class="pm" data-act="pm" aria-label="Azioni per ${esc(t.t)}">${o.map(([v,l])=>`<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>`;
}
function pmAct(id,v){
  const t=tasks[id];if(!t||!v)return;
  if(v==='edit'){openEdit(id);return}
  const T=today(),prev={...t};let n=null,msg='',m;
  if((m=v.match(/^fix:(\d{4}-\d{2}-\d{2})@(\d{1,4})$/))){const d=okDate(m[1]);if(!d)return;const x=num(+m[2],0,1439,0);n={...t,tm:hhmm(x),d};msg='Fissata alle '+hhmm(x)+(d!==T?' · '+fmtl(d):'')}
  else if(v==='d1'){n=moveTo(t,add(T,1),T);msg='Rimandata a domani'}
  else if(v.startsWith('next:')){const d=okDate(v.slice(5));if(!d)return;n=moveTo(t,d,T);msg='Spostata a '+fmtl(d)}
  else if(v==='week'){const d=add(wstart(T),7);n=moveTo(t,d,T);msg='Spostata a '+fmtl(d)}
  else if(v==='none'){if(t.r)return;if(t.k==='app'){toast('Un appuntamento ha bisogno di una data');return}n={...moveTo(t,'',T),tm:''};msg='Data tolta'}
  else if(v==='untime'){n={...t,tm:''};msg='Orario sbloccato'}
  else return;
  if(putTask(id,n)===false)return;
  toast(msg,undoMove(id,n,prev));
}
// Undo of a move: only date and time, and only if nobody changed them in the meantime.
const undoMove=(id,n,prev)=>()=>{const u=undoPatch(tasks[id],n,prev);if(!u){toast('Non annullata: nel frattempo è cambiata');return}putTask(id,u)};
const tmCell=(s,e)=>`<span class="tm"><b>${hhmm(s)}</b>${e==null?'':`<small>${hhmm(e)}</small>`}</span>`;
// ctx = {day, src}: day is always a validated date (never a DB value); src holds the forecast
// copies of recurring tasks (virtual ids with '#'), shown dashed, not draggable, open the series.
function tlRow(b,ctx={}){
  const D=ctx.day||today(),dd=D?` data-drop="${esc(D)}" data-s="${num(b.s,0,1439,0)}"`:'';
  if(b.type==='free')return`<li class="free"${dd}${D?` data-e="${num(b.e,0,1440,0)}"`:''}>${tmCell(b.s,b.e)}<span>Libero · ${fmin(b.e-b.s)}</span></li>`;
  if(b.type==='brk')return`<li class="brk${b.past?' past':''}">${tmCell(b.s,b.e)}<span>Pausa</span></li>`;
  const x=tasks[b.id]||(ctx.src&&Object.hasOwn(ctx.src,b.id)&&ctx.src[b.id]);if(!x)return'';
  if(x.ghost)return`<li class="task ghost" data-id="${esc(x.src)}">${tmCell(b.s,b.e)}<button type="button" class="tx" data-act="edit"><span class="tt">${esc(x.t)}</span><span class="meta"><span>↻ Ripetizione prevista</span></span></button></li>`;
  const t={id:b.id,...x},a=areaOf(t.a),d=fmin(b.e-b.s),est=b.est0?`<span class="est0">Stima? ${d}</span>`:d,m=[`<span class="ar" style="--c:${okColor(a.c)}">${esc(a.name)}</span>`];
  if(b.type==='app')m.push(`<span>Appuntamento · ${est}</span>`);
  else if(b.type==='fix')m.push(`<span>A ora fissa · ${est}</span>`);
  else m.push(b.est0?est:`<span>${d}</span>`);
  if(t.pr)m.push(`<span class="pr${t.pr}">${PRI[t.pr]}</span>`);
  if(t.s!=='todo')m.push(`<span class="badge">${ST[t.s]}${t.s==='wait'&&t.wf?' · '+esc(t.wf):''}</span>`);
  if(b.late)m.push('<span class="od">In ritardo</span>');
  if(b.overlap)m.push('<span class="od">Si sovrappone</span>');
  if(t.r)m.push(`<span>↻ ${RECS[t.r]}</span>`);
  if(t.sub.length)m.push(`<span>Checklist ${t.sub.filter(s=>s.k).length}/${t.sub.length}</span>`);
  return`<li class="task p${t.pr} b-${b.type}${b.past?' past':''}${vis(t)?'':' dim'}" data-id="${esc(t.id)}"${b.type==='task'?dd:''}${t.done?'':' data-drag'}>${tmCell(b.s,b.e)}<button type="button" class="chk" data-act="toggle" aria-label="Segna come fatta"></button><button type="button" class="tx" data-act="edit"><span class="tt">${esc(t.t)}</span><span class="meta">${m.join('')}</span></button>${pmenu(t,b.type,b,D)}</li>`;
}
const modeBtns=list=>`<div class="mrow pmrow"><button type="button" class="chip" data-act="go" data-to="pianifica">Pianifica la giornata</button><button type="button" class="chip" data-act="pmode">${list?'Vedi a orari':"Torna all'elenco"}</button></div>`;
function planSec(p,o={}){
  const s=p.stats,has=p.blocks.some(b=>b.type==='app'||b.type==='fix'||b.type==='task')||p.over.length>0;
  const nowRow=`<li class="now">${tmCell(p.nowMin)}<span>Adesso</span></li>`;
  let tl='',nowDone=!(p.isToday&&p.nowMin>=p.wh.s&&p.nowMin<=p.wh.e);
  for(const b of p.blocks){if(!nowDone&&b.s>p.nowMin){tl+=nowRow;nowDone=true}tl+=tlRow(b,{day:p.day,src:o.src})}
  if(!nowDone)tl+=nowRow;
  const sm=`${fmin(s.free)} libere`+(s.apps?` · ${s.apps} ${s.apps===1?'appuntamento':'appuntamenti'}`:'');
  const note=p.blocks.some(b=>b.type==='task')?'<p class="note pnote">Gli orari in grigio sono proposte e si aggiornano da soli. Per bloccarne uno: ⋯ → Fissa.</p>':'';
  const empty=p.isToday?'Niente in programma per oggi. Aggiungi qui sopra o apri «Pianifica la giornata».':'Niente in programma per questo giorno.';
  return`<section class="sec plan"${o.drop?` data-drop="${esc(p.day)}"`:''}><h2${o.hid?` id="${o.hid}" tabindex="-1"`:''}>${esc(long(p.day))}<small>${sm}</small></h2>${o.compact||view()!=='oggi'?'':modeBtns(false)}${planBar(p)}${has?note+`<ol class="tl">${tl}</ol>`:`<p class="empty">${empty}</p>`}</section>`;
}
function whyTxt(o){
  if(o.why==='tardi')return'Orario di lavoro finito';
  if(o.why==='capacita')return`Oltre le ${cap}h di lavoro operativo`;
  return o.maxGap>0?`Serve ${fmin(o.dur)}: lo spazio libero più lungo è ${fmin(o.maxGap)}`:`Serve ${fmin(o.dur)}: non resta spazio libero`;
}
// «Non ci sta oggi» shows what passes the filters, like the other right-hand sections.
const overList=p=>p.over.filter(o=>tasks[o.id]).map(o=>({o,t:{id:o.id,...tasks[o.id]}})).filter(x=>vis(x.t));
function overSec(p){
  const L=overList(p);if(!L.length)return'';
  const T=today(),A=all(),po=popts(),mins=L.reduce((n,x)=>n+x.o.dur,0);
  // «Sposta tutte…» only for today: moveAllOver() works on today's plan.
  return`<section class="sec over"><h2>${p.isToday?'Non ci sta oggi':'Non ci sta in questo giorno'}<small>${L.length} · ${fmin(mins)}</small></h2><ul class="list">${L.map(({o,t})=>row(t,{noDate:false,why:whyTxt(o),next:firstFit(t,T,A,po),pm:pmenu(t,'over',null,p.day),dnd:true})).join('')}</ul>${p.isToday?'<div class="mrow" style="margin:8px 0 12px"><button type="button" class="btn" data-act="pnextall">Sposta tutte al primo giorno libero</button></div>':''}</section>`;
}
function moveAllOver(){
  if(!ready){toast('Un attimo: sto collegando i dati…');return}
  const T=today(),po=popts(),A=all(),L=overList(plan(T,A,po)),moved=[];
  for(const{t}of L){const c=A.find(x=>x.id===t.id),d=c&&firstFit(c,T,A,po);if(!d)continue;moved.push([t.id,{...tasks[t.id]}]);Object.assign(c,moveTo(c,d,T));putTask(t.id,moveTo(tasks[t.id],d,T),true)}
  render();
  if(!moved.length){toast('Nessun giorno libero nei prossimi 30 giorni');return}
  toast(moved.length===1?'Spostata 1 attività':`Spostate ${moved.length} attività`,()=>{for(const[id,pv]of moved)putTask(id,pv,true);render()});
}
function reviewBanner(){
  const T=today(),q=reviewQueue(all(),T);if(!q.length)return'';
  const late=q.filter(id=>tasks[id]&&tasks[id].d).length,nd=q.length-late;
  if(lsGet('agenda:rev')!==T&&!(rv&&rv.end&&rv.day===T)){const p=[];if(late)p.push(`<b>${late}</b> in ritardo`);if(nd)p.push(`<b>${nd}</b> senza data`);return`<a class="more" href="#pianifica"><span>${p.join(' · ')}</span><span>Pianifica la giornata →</span></a>`}
  return nd?`<a class="more" href="#pianifica"><span><b>${nd}</b> senza data da pianificare</span><span>Pianifica →</span></a>`:'';
}

/* views */
function vOggi(){return omode==='list'?vOggiList():vOggiPlan()}
function vOggiPlan(){
  // The plan uses every open task (filters would free fake time); hidden ones are dimmed.
  const T=today(),p=dayPlan(T),L=open(),right=[];
  const ov=overSec(p);if(ov)right.push(ov);
  const ut=p.untimed.filter(id=>tasks[id]).map(id=>({id,...tasks[id]})).filter(vis);
  if(ut.length)right.push(sec('Appuntamenti senza orario',ut,'',{noDate:true,dnd:true}));
  const lapp=L.filter(t=>t.k==='app'&&t.d&&t.d<T);
  if(lapp.length)right.push(sec('Appuntamenti passati',lapp,'',{move:true,dnd:true},'late'));
  const wait=L.filter(t=>t.s==='wait');
  if(wait.length)right.push(sec('In attesa di risposta',wait,'',{dnd:true}));
  const left=planSec(p,{drop:T});
  return reviewBanner()+(right.length?`<div class="cols"><div>${left}</div><div>${right.join('')}</div></div>`:left);
}
// Oggi as a plain list: today's appointments on top, then what to do (late and urgent first),
// then what waits for an answer. The timed plan stays one tap away («Vedi la giornata a orari»).
function appRow(t){
  const a=areaOf(t.a),tm=okTime(t.tm),past=!!tm&&toMin(tm)+durOf(t)<=nowMin();
  return`<li class="task arow p${t.pr}${past?' past':''}" data-id="${esc(t.id)}" data-drag><button type="button" class="chk" data-act="toggle" aria-label="Segna come fatta"></button><button type="button" class="tx" data-act="edit"><span class="at"><b>${tm?esc(tm):'—'}</b><span class="tt">${esc(t.t)}</span></span></button><span class="ar ad" style="--c:${okColor(a.c)}" title="${esc(a.name)}"><span class="vh">${esc(a.name)}</span></span></li>`;
}
function vOggiList(){
  const T=today(),L=open(),late=t=>!!t.d&&t.d<T;
  const apps=L.filter(t=>t.k==='app'&&t.d===T).sort((x,y)=>cmp(okTime(x.tm)||'99',okTime(y.tm)||'99')||(x.c-y.c));
  const urg=(x,y)=>(late(y)-late(x))||(late(x)&&late(y)?cmp(x.d,y.d):0)||(y.pr-x.pr)||cmp(x.tm||'99',y.tm||'99')||(x.c-y.c);
  const todo=L.filter(t=>t.d&&t.d<=T&&!(t.k==='app'&&t.d===T)).sort(urg);
  const wait=L.filter(t=>t.s==='wait'&&!(t.d&&t.d<=T));
  const mins=todo.reduce((n,t)=>n+t.est,0);
  const ov=overList(dayPlan(T)),ovm=ov.reduce((n,x)=>n+x.o.dur,0);
  const ovH=ov.length?`<div class="ovw"><span>${esc(nonCi(ov.length))} oggi (${fmin(ovm)})</span><button type="button" class="lnk" data-act="pnextall">Sposta al primo giorno libero</button></div>`:'';
  const rows=todo.map(t=>late(t)?row(t,{noDate:true,why:t.k==='app'?(t.d===add(T,-1)?'Era ieri':'Era il '+fmtl(t.d)):'In ritardo · '+fmtl(t.d),pm:pmenu(t,t.k==='app'?'app':'over',null,T),dnd:true}):row(t,{noDate:true,dnd:true})).join('');
  const appsH=apps.length?`<section class="sec oapps"><h2>Appuntamenti<small>${apps.length}</small></h2><ul class="list">${apps.map(appRow).join('')}</ul></section>`:'';
  const todoH=`<section class="sec otodo" data-drop="${esc(T)}"><h2>Da fare<small>${todo.length}${mins?' · '+fmin(mins):''}</small></h2>${ovH}${todo.length?`<ul class="list">${rows}</ul>`:`<p class="empty">${f.q||f.area||f.pri?'Nessuna attività con questi filtri.':'Niente da fare per oggi.'}</p>`}</section>`;
  const waitH=wait.length?sec('In attesa di risposta',wait,'',{dnd:true},'owait'):'';
  const q=reviewQueue(all(),T),nd=q.filter(id=>tasks[id]&&!tasks[id].d).length;
  const pian=nd?`<a class="lnk" href="#pianifica"><b>${nd}</b> senza data da pianificare →</a>`:'<a class="lnk" href="#pianifica">Pianifica la giornata →</a>';
  const side=(apps.length?1:0)+(wait.length?1:0);
  return`<div class="oggi${side===2?' duo':side===1?' one':''}">${appsH}${todoH}${waitH}</div><div class="ofoot"><button type="button" class="lnk" data-act="pmode">Vedi la giornata a orari</button>${pian}</div>`;
}
function vSett(){
  const T=today(),L=open(),A=all(),po=popts();
  let h='<div class="grid">'+sec('Da pianificare',L.filter(t=>!t.d),'Tutto ha una data.',{move:true,noDate:true,dnd:true,drop:'none'});
  for(let i=0;i<7;i++){const s=add(T,i),list=L.filter(t=>i===0?(t.d&&t.d<=s):t.d===s);h+=sec(i===0?'Oggi':esc(long(s)),list,i===0?'Giornata libera.':'Libero.',{move:true,noDate:i!==0,dnd:true,drop:s},'',planBar(plan(s,A,po),true))}
  const later=L.filter(t=>t.d>add(T,6));
  if(later.length)h+=sec('Più avanti',later,'',{move:true,dnd:true});
  return h+'</div>';
}
/* «Mese» (#mese): month grid plus the plan of the selected day; cal.m / cal.sel only in memory */
function vMese(){
  calInit();
  const T=today(),A=all(),po=popts(),grid=monthGrid(cal.m),gh=ghosts(A,T,grid[41],grid[0]),idx=monthIndex(A,T);
  // The arrival cell flashes; kept for the length of the animation so the echo render of the write does not cut it.
  const flash=cal.flash;if(flash)setTimeout(()=>{if(cal.flash===flash)cal.flash=''},900);
  const title=cap1(toD(cal.m+'-01').toLocaleDateString('it-IT',{month:'long',year:'numeric'}));
  const WD=[['L','lun'],['M','mar'],['M','mer'],['G','gio'],['V','ven'],['S','sab'],['D','dom']];
  let cells='';
  for(const d of grid){
    const i=dayInfo(d,idx,T,po,gh),items=i.items.filter(vis),gs=i.ghosts.filter(vis),g=toD(d).getDay();
    const cls=['md',d.slice(0,7)!==cal.m&&'out',(g===0||g===6)&&'we',d<T&&'past',d===T&&'today',d===cal.sel&&'sel',i.level==='late'&&'late',`lv-${i.level}`,d===flash&&'flash'].filter(Boolean).join(' ');
    const its=[...items,...gs],dots=its.slice(0,4).map(t=>`<i class="${t.ghost?'g':t.k==='app'?'a':'o'}" style="--c:${okColor(areaOf(t.a).c)}"></i>`).join('')+(its.length>4?'<i class="more"></i>':'');
    const chips=its.slice(0,3).map(t=>t.ghost
      ?`<button type="button" class="mc g" data-id="${esc(t.src)}" data-act="edit" tabindex="-1">↻ ${esc(t.t)}</button>`
      :`<button type="button" class="mc${t.k==='app'?' a':''}" data-id="${esc(t.id)}" data-act="edit" data-drag tabindex="-1" style="--c:${okColor(areaOf(t.a).c)}">${t.tm?`<b>${esc(t.tm)}</b> `:''}${esc(t.t)}</button>`).join('')
      +(its.length>3?`<span class="mmore">+${its.length-3}</span>`:'');
    const bar=['ok','high','over'].includes(i.level)?`<span class="mld" aria-hidden="true"><i style="width:${Math.max(8,num(i.pct,0,100,0))}%"></i></span>`:'';
    cells+=`<div class="${cls}" data-act="mday" data-d="${d}" data-drop="${d}"><button type="button" class="mdn" data-act="mday" data-d="${d}" tabindex="${d===cal.sel?0:-1}" aria-pressed="${d===cal.sel}"${d===T?' aria-current="date"':''} aria-label="${esc(cellLabel(d,i,T))}">${+d.slice(8)}</button><span class="mdots" aria-hidden="true">${dots}</span><span class="mcs">${chips}</span>${bar}</div>`;
  }
  const head=`<div class="mhd"><button type="button" class="btn" data-act="cmon" data-n="-1" aria-label="Mese precedente">‹</button><h2>${esc(title)}</h2><button type="button" class="btn" data-act="cmon" data-n="1" aria-label="Mese successivo">›</button><button type="button" class="btn" data-act="cmon" data-n="0">Oggi</button></div>`;
  const wd=`<div class="mwd" aria-hidden="true">${WD.map(([a,b])=>`<span><b>${a}</b><i>${b}</i></span>`).join('')}</div>`;
  const leg='<p class="note mleg">■ appuntamento · ○ attività · ◌ ripetizione prevista · barra = carico del giorno</p>';
  const nd=open().filter(t=>!t.d);
  return`<div class="mlay"><div class="mwrap">${head}${wd}<div class="mgrid" aria-label="${esc(title)}">${cells}</div>${leg}</div><div class="mside">${dayPanel(cal.sel,A,gh,po)}${sec('Senza data',nd,'Tutto ha una data.',{move:true,noDate:true,dnd:true,drop:'none'})}</div></div>`;
}
// Accessible name of a day cell, e.g. «Lunedì 14 dicembre: 2 appuntamenti e 3 attività, pianificate 4h su 6h, 1 non ci sta».
function cellLabel(d,i,T){
  const c=[];
  if(i.apps)c.push(i.apps===1?'1 appuntamento':`${i.apps} appuntamenti`);
  if(i.todos)c.push(`${i.todos} attività`);
  let s=long(d)+(d===T?', oggi':'')+': '+(c.length?c.join(' e '):i.ghosts.length?'nessun impegno fissato':'nessun impegno');
  if(i.planned)s+=`, pianificate ${fmin(i.planned)} su ${fmin(i.budget)}`;
  if(i.overN)s+=', '+nonCi(i.overN);
  if(i.level==='late')s+=', in ritardo';
  if(i.ghosts.length)s+=`, ${i.ghosts.length} ${i.ghosts.length===1?'ripetizione prevista':'ripetizioni previste'}`;
  return s;
}
// Panel of the selected day: today and later = the same plan as «Oggi» (forecasts included);
// past days = what is still open there (it can be moved) and what was done.
function dayPanel(D,A,gh,po){
  const T=today();
  if(D>=T){
    const src=Object.fromEntries(gh.filter(g=>g.d===D).map(g=>[g.id,g]));
    const p=plan(D,A.concat(gh),po);
    const ut=p.untimed.map(id=>tasks[id]?{id,...tasks[id]}:src[id]).filter(t=>t&&!t.ghost&&vis(t));
    return planSec(p,{hid:'mdh',src,drop:D})+overSec(p)
      +(ut.length?sec('Appuntamenti senza orario',ut,'',{noDate:true,dnd:true}):'');
  }
  const L=A.filter(t=>t.d===D&&vis(t)).sort(sortT),dn=L.filter(t=>t.done);
  return sec(esc(long(D)),L.filter(t=>!t.done),'Niente di aperto in questo giorno.',{move:true,noDate:true,dnd:true,hid:'mdh'},'late')
    +(dn.length?sec('Fatte',dn,'',{noDate:true}):'');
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
  const bon=wh.be>wh.bs;
  h+=`<section class="sec"><h2>Orario di lavoro</h2>
<p class="note" style="margin-top:0">Il piano di Oggi mette le attività negli spazi liberi tra gli appuntamenti, dentro questo orario. Vale su tutti i tuoi dispositivi. «Primo giorno libero» e «Settimana prossima» propongono solo giorni da lunedì a venerdì.</p>
<div class="f2"><label>Inizio<input id="whs" type="time" step="300" value="${hhmm(wh.s)}"></label><label>Fine<input id="whe" type="time" step="300" value="${wh.e>=1440?'23:59':hhmm(wh.e)}"></label></div>
<label class="ck"><input id="wbon" type="checkbox"${bon?' checked':''}> Pausa pranzo</label>
<div class="f2" id="wbrow"${bon?'':' hidden'}><label>Dalle<input id="wbs" type="time" step="300" value="${bon?hhmm(wh.bs):'13:00'}"></label><label>Alle<input id="wbe" type="time" step="300" value="${bon?(wh.be>=1440?'23:59':hhmm(wh.be)):'14:00'}"></label></div>
<div style="height:10px"></div></section>`;
  h+=`<section class="sec"><h2>Ore operative al giorno</h2><p class="note" style="margin-top:0">Tetto al lavoro operativo pianificato in un giorno, appuntamenti esclusi. Il piano non va oltre, anche se c'è spazio libero.</p><div class="mrow"><select id="capsel" style="max-width:220px" aria-label="Ore operative al giorno">${[2,3,4,5,6,7,8,9,10,12].map(n=>`<option value="${n}"${n===cap?' selected':''}>${n} ore al giorno</option>`).join('')}</select></div><div style="height:10px"></div></section>`;
  h+=`<section class="sec"><h2>Aree</h2>`;
  for(const a of areas)h+=`<div class="mrow"><input data-rename="${esc(a.id)}" value="${esc(a.name)}" aria-label="Nome area" maxlength="40"><div class="sw">${COLORS.map(c=>`<button type="button" data-act="color" data-area="${esc(a.id)}" data-c="${c}" style="--c:${c}" aria-label="Colore" aria-pressed="${c===a.c}"></button>`).join('')}</div><button type="button" class="btn danger" data-act="delarea" data-area="${esc(a.id)}"${areas.length<2?' disabled':''}>${areaArm===a.id?'Conferma':'Elimina'}</button></div>`;
  if(areaArm)h+=`<p class="note">Le attività dell'area eliminata passano a «${esc((areas.find(x=>x.id!==areaArm)||{}).name)}».</p>`;
  h+=`<form class="mrow" id="newarea" style="margin-bottom:12px"><input name="n" placeholder="Nuova area" maxlength="40" aria-label="Nuova area"><button class="btn">Aggiungi area</button></form></section>`;
  h+=feedSec();
  h+=`<section class="sec"><h2>Backup ed esportazione</h2><p class="note" style="margin-top:0">Copia un backup completo (JSON) o un elenco per Excel/Numbers (CSV con punto e virgola).</p><div class="mrow"><button type="button" class="btn" data-act="cpjson">Copia backup JSON</button><button type="button" class="btn" data-act="cpcsv">Copia CSV</button></div>
<label style="margin-top:12px">Ripristina da backup: incolla qui il JSON (anche quello della versione precedente)<textarea id="imp" placeholder='{"areas":[…],"tasks":{…}}'>${esc(impText)}</textarea></label><div class="mrow" style="margin-bottom:12px"><button type="button" class="btn" data-act="import">${impArm?'Conferma importazione':'Importa'}</button><span class="note">Le attività con lo stesso identificativo vengono sovrascritte.</span></div></section>`;
  h+=`<section class="sec"><h2>Come funziona</h2><p class="note" style="margin-top:0">Le attività sono salvate nel tuo database Supabase e sincronizzate in tempo reale su tutti i dispositivi in cui hai fatto l'accesso. Sono private: le vedi solo tu. Senza rete puoi continuare a lavorare: le modifiche partono appena torna la connessione.</p><p class="note">Scorciatoie nell'inserimento veloce: <b>oggi</b>, <b>domani</b>, <b>lun…dom</b>, <b>12/12</b>, <b>15:30</b> o <b>alle 15</b>, <b>30m</b> / <b>1h30</b>, <b>ogni settimana</b> / <b>ogni lun</b>, <b>#area</b>, <b>!</b> per priorità alta.</p><p class="note"><b>dalle 10 alle 11</b> o <b>10:00-11:00</b> per un appuntamento, <b>1 ora</b>, <b>45 minuti</b>, <b>mezz'ora</b>. Parole come <i>riunione</i>, <i>call</i>, <i>visita</i>, <i>dentista</i> insieme a un orario creano un appuntamento.</p><p class="note">Tastiera: N nuova attività, P pianifica la giornata, M mese, / cerca, 1–8 cambia vista, Esc chiude. Nel Mese: frecce per spostarti tra i giorni, PagSu/PagGiù per cambiare mese, T per tornare a oggi.</p><p class="note">Per spostare un'attività tienila premuta e trascinala su un giorno o su un orario; col mouse basta trascinarla. Oppure usa ⋯ o «Sposta…».</p></section>`;
  return h;
}
/* Preferenze → «Calendario dell'iPhone e del Mac»: feed state only in memory (feed), never stored */
const FEED_ERR={offline:'Serve la connessione per gestire il calendario.',schema:'Database da aggiornare: esegui la migrazione 003 in Supabase.',other:'Calendario non disponibile: riprova più tardi.'};
const feedUid=()=>(Sync.currentUser()||{}).id||'';
async function feedLoad(){feed={...feed,st:'load'};const uid=feedUid();let n;try{const r=await Sync.feedGet();n=r?{st:'on',tok:r.tok,todos:r.todos,msg:''}:{st:'off',tok:'',todos:false,msg:''}}catch(e){n={st:'err',tok:'',todos:false,msg:FEED_ERR[e&&e.kind]||FEED_ERR.other}}if(feedUid()!==uid)return;feed=n;scheduleRender()}
async function feedAct(v){
  if(v==='retry'){feedLoad();render();return}
  if(v==='copy'){copyText(Sync.feedUrl(feed.tok),'#feedurl');return}
  if((v==='rotate'||v==='off')&&feedArm!==v){feedArm=v;render();return}
  feedArm='';
  const uid=feedUid(),same=()=>feedUid()===uid;   // an answer for a user who has gone is dropped
  try{
    // «Attiva» reads the real state first: if another device already turned it on, its link is kept (no rotation).
    if(v==='on'){const cur=await Sync.feedGet();if(!same())return;if(cur){feed={st:'on',tok:cur.tok,todos:cur.todos,msg:''};toast('Il calendario era già attivo: ecco il link')}else{const tok=await Sync.feedRotate();if(!same())return;feed={st:'on',tok,todos:false,msg:''};toast('Calendario attivato')}}
    else if(v==='rotate'){const tok=await Sync.feedRotate();if(!same())return;feed={st:'on',tok,todos:feed.todos,msg:''};toast('Nuovo link creato: aggiorna la sottoscrizione nel Calendario')}
    else if(v==='off'){await Sync.feedOff();if(!same())return;feed={st:'off',tok:'',todos:false,msg:''};toast('Calendario disattivato: il link non funziona più')}
  }catch(e){if(!same())return;toast(FEED_ERR[e&&e.kind]||FEED_ERR.other)}
  render();
}
async function feedTodosSet(on){try{await Sync.feedTodos(on);feed.todos=on;toast('Impostazione salvata')}catch(e){toast(e&&e.kind==='gone'?'Il calendario non è più attivo':FEED_ERR[e&&e.kind]||FEED_ERR.other);if(e&&e.kind==='gone')feed.st='idle';render()}}
function feedSec(){
  if(feed.st==='idle')feedLoad();          // asynchronous: shows «Caricamento…» until it answers
  const intro='<p class="note" style="margin-top:0">Vedi i tuoi appuntamenti e le attività a ora fissa nell\'app Calendario, accanto agli altri calendari. È in sola lettura: le modifiche si fanno qui. Il Calendario lo aggiorna da solo, di solito entro un\'ora.</p>';
  const url=feed.st==='on'?Sync.feedUrl(feed.tok):'';   // 64 hex characters checked by feedUrl(), escaped anyway
  let b;
  if(feed.st==='off')b=intro+'<div class="mrow" style="margin:0 0 12px"><button type="button" class="btn go" data-act="feed" data-v="on">Attiva il calendario</button></div>';
  else if(feed.st==='err'||(feed.st==='on'&&!url))b=`<p class="note" style="margin-top:0">${esc(feed.msg||FEED_ERR.other)}</p><div class="mrow" style="margin:0 0 12px"><button type="button" class="btn" data-act="feed" data-v="retry">Riprova</button></div>`;
  else if(feed.st==='on')b=intro+`<p class="note">Il link funziona come una chiave: chi lo conosce vede titoli e orari, non le note. Non contiene il tuo nome né la tua email. Se pensi che l'abbia qualcun altro, tocca «Cambia link».</p>
<input id="feedurl" class="feedurl" readonly value="${esc(url)}" aria-label="Link del calendario">
<div class="mrow"><a class="btn go" href="${esc(url.replace(/^https:\/\//,'webcal://'))}">Iscriviti nel Calendario</a><button type="button" class="btn" data-act="feed" data-v="copy">Copia link</button></div>
<label class="ck"><input id="feedtodos" type="checkbox"${feed.todos?' checked':''}> Includi anche le attività senza orario (come eventi di un giorno intero, con ☐)</label>
<details class="note"><summary>Se il pulsante non apre il Calendario</summary><p>Copia il link, poi: sull'iPhone apri Impostazioni → App → Calendario → Account calendario → Aggiungi account → Altro → Aggiungi calendario sottoscritto; sul Mac apri Calendario → Archivio → Nuova sottoscrizione calendario… e incollalo. Sul Mac scegli «Sul Mac» come posizione se non vuoi che passi da iCloud.</p></details>
<div class="mrow" style="margin:0 0 12px"><button type="button" class="btn" data-act="feed" data-v="rotate">${feedArm==='rotate'?'Conferma: il vecchio link smette di funzionare':'Cambia link'}</button><button type="button" class="btn danger" data-act="feed" data-v="off">${feedArm==='off'?'Conferma: disattiva il calendario':'Disattiva'}</button></div>`;
  else b='<p class="note" style="margin-top:0">Caricamento…</p>';
  return`<section class="sec"><h2>Calendario dell'iPhone e del Mac</h2>${b}</section>`;
}
function setWh(){
  const on=$('#wbon').checked,s=toMin($('#whs').value),e=toMin($('#whe').value);
  let bs=0,be=0,reon=false;
  if(on&&!(wh.be>wh.bs)){bs=780;be=840;reon=true}       // break switched back on: default 13:00–14:00
  else if(on){bs=toMin($('#wbs').value);be=toMin($('#wbe').value)}
  if(s<0||e<0){render();return}
  if(e<=s){toast("L'orario di fine deve essere dopo l'inizio");render();return}
  if(on&&(bs<0||be<0||be<=bs)){toast("La pausa deve finire dopo l'inizio");render();return}
  // No render(): it would replace the field that is getting the focus (and its picker on iPhone).
  wh=cleanWh({s,e,bs,be});Sync.saveProfile(areas,cap,wh);
  $('#wbrow').hidden=!(wh.be>wh.bs);
  if(reon){$('#wbs').value=hhmm(wh.bs);$('#wbe').value=hhmm(wh.be)}
}

/* «Pianifica la giornata» (#pianifica): state only in memory, never in the URL or the DB */
const RVK={oggi:'oggi',domani:'domani',libero:'avanti',sett:'avanti','salta-ric':'avanti',nodata:'nodata',fatta:'fatta',elim:'elim',lascia:'lasciate'};
function rvStart(){const T=today();rv={day:T,ids:reviewQueue(all(),T),i:0,acted:{},log:{oggi:0,domani:0,avanti:0,nodata:0,fatta:0,elim:0,lasciate:0},end:false}}
// A card is shown if the task still exists and is open; untouched ones that no longer need
// a decision (dated today or later, e.g. moved on another device) are skipped.
const rvOk=id=>{const t=tasks[id];return!!t&&!t.done&&(!!rv.acted[id]||!(t.d&&t.d>=today()))};
function rvCur(){
  while(rv.i<rv.ids.length&&!rvOk(rv.ids[rv.i]))rv.i++;
  if(rv.i<rv.ids.length)return rv.ids[rv.i];
  if(!rv.end){rv.end=true;lsSet('agenda:rev',rv.day)}
  return null;
}
function rvMark(id,v){const o=rv.acted[id];if(o&&RVK[o])rv.log[RVK[o]]--;if(v){rv.acted[id]=v;rv.log[RVK[v]]++}else delete rv.acted[id]}
function vPianifica(){
  if(rv&&rv.day!==today())rv=null;
  if(!rv)return rvIntro();
  const id=rvCur();return id?rvCard(id):rvEnd();
}
function rvIntro(){
  const T=today(),q=reviewQueue(all(),T),p=dayPlan(T),out='<button type="button" class="btn" data-act="go" data-to="oggi">Vai a Oggi</button>';
  if(!q.length)return`<section class="sec"><h2>Tutto in ordine</h2><p class="note" style="margin-top:0">Niente in ritardo e niente senza data.</p></section>${planSec(p,{compact:true})}<div class="mrow" style="margin:0 0 12px">${out}</div>`;
  const late=q.filter(id=>tasks[id]&&tasks[id].d).length,nd=q.length-late;
  return`<section class="sec"><h2>Prima di iniziare la giornata</h2><p class="note" style="margin-top:0">Rivedi una alla volta le attività in ritardo e quelle senza data, e decidi quando farle. Nulla cambia finché non tocchi un pulsante.</p><div class="figs"><div><b${late?' class="od"':''}>${late}</b><span>In ritardo</span></div><div><b>${nd}</b><span>Senza data</span></div><div><b>${p.stats.apps}</b><span>Appuntamenti oggi</span></div><div><b>${fmin(p.stats.free)}</b><span>Libere oggi</span></div></div><div class="mrow" style="margin:0 0 12px"><button type="button" class="btn go" data-act="rv" data-v="start">Inizia (${q.length})</button>${out}</div></section>`;
}
function rvCard(id){
  const T=today(),t={id,...tasks[id]},p=dayPlan(T),n=rv.ids.length,a=areaOf(t.a),late=!!t.d&&t.d<T,app=late&&t.k==='app';
  let eb,ebc='';
  if(app){eb=`Appuntamento passato · ${fmtl(t.d)}${t.tm?' alle '+t.tm:''}`;ebc=' od'}
  else if(late){const g=Math.round((toD(T)-toD(t.d))/864e5);eb=g===1?'In ritardo da ieri':`In ritardo da ${g} giorni · era ${fmt(t.d)}`;ebc=' od'}
  else if(!t.d)eb='Senza data'+(t.c?' · aggiunta il '+new Date(t.c).toLocaleDateString('it-IT',{day:'numeric',month:'short'}):'');
  else eb=`Pianificata · ${fmtl(t.d)}${t.tm?' alle '+t.tm:''}`;
  const m=[`<span class="ar" style="--c:${okColor(a.c)}">${esc(a.name)}</span>`];
  if(t.pr)m.push(`<span class="pr${t.pr}">${PRI[t.pr]}</span>`);
  m.push(`<span>${t.est?fmin(t.est):'Nessuna stima'}</span>`);
  if(t.r)m.push(`<span>↻ ${RECS[t.r]}</span>`);
  if(t.sub.length)m.push(`<span>Checklist ${t.sub.filter(x=>x.k).length}/${t.sub.length}</span>`);
  if(t.s==='wait')m.push(`<span>In attesa${t.wf?' di '+esc(t.wf):''}</span>`);
  // free operative time left today, not counting this task if the plan already holds it
  const mine=p.blocks.some(b=>b.id===id&&b.type==='task')?durOf(t):0,rest=Math.max(0,p.stats.budget-p.stats.planned+mine);
  const line=durOf(t)>rest?`<p class="note est0">Oggi non ci sta: restano ${fmin(rest)}</p>`:`<p class="note">Oggi restano ${fmin(rest)} libere</p>`;
  const B=(v,l,cls,k)=>`<button type="button" class="btn${cls?' '+cls:''}" data-act="rv" data-v="${v}">${esc(l)}${k?`<kbd>${k}</kbd>`:''}</button>`;
  let acts='';
  if(app)acts=B('fatta','Si è svolto · Fatto','go','F')+B('domani','Domani'+(t.tm?' alle '+t.tm:''),'','D')+B('cambia','Cambia data e ora…','','')+B('elim','Elimina','danger','Canc');
  else{
    const tom=add(T,1),nx=t.k==='app'?'':firstFit(t,T,all(),popts()),wk=add(wstart(T),7);
    acts=B('oggi','Oggi','go','O')+B('domani',nx===tom?"Domani · c'è spazio":'Domani','','D');
    if(nx&&nx!==tom)acts+=B('libero','Primo giorno libero · '+fmt(nx),'','L');
    acts+=B('sett','Settimana prossima · '+fmtl(wk),'','S');
    if(late&&!t.r)acts+=B('nodata','Senza data','','X');
    if(!t.d)acts+=B('lascia','Lascia senza data','','X');
    if(late&&t.r)acts+=B('salta-ric','Salta a '+fmtl(skipDate(t,T)),'','R');
    acts+=B('fatta','Fatta','','F')+B('elim','Elimina','danger','Canc');
  }
  const nav=`<div class="rvn"><button type="button" class="btn" data-act="rv" data-v="back"${rv.i?'':' disabled'}>← Indietro</button><button type="button" class="btn" data-act="rv" data-v="skip">Salta →</button><button type="button" class="btn" data-act="go" data-to="oggi">Esci</button></div>`;
  const prog=`<div class="load"><div class="bar"><i style="width:${Math.round((rv.i+1)/n*100)}%"></i></div><span>${rv.i+1} di ${n}</span></div>`;
  return`<div class="rv"><section class="sec rvc">${prog}<p class="rve${ebc}">${esc(eb)}</p><h2 id="rvt" class="rvt" tabindex="-1">${esc(t.t)}</h2><div class="meta">${m.join('')}</div>${t.n?`<p class="note">${esc(t.n.slice(0,140))}${t.n.length>140?'…':''}</p>`:''}${line}<div class="rva">${acts}</div>${nav}</section><div class="rvside">${planSec(p,{compact:true})}</div></div>`;
}
function rvEnd(){
  const l=rv.log,pl=(n,a,b)=>`${n} ${n===1?a:b}`,s=[];
  if(l.oggi)s.push(`${l.oggi} a oggi`);
  if(l.domani)s.push(`${l.domani} a domani`);
  if(l.avanti)s.push(`${l.avanti} più avanti`);
  if(l.nodata)s.push(`${l.nodata} senza data`);
  if(l.fatta)s.push(pl(l.fatta,'fatta','fatte'));
  if(l.elim)s.push(pl(l.elim,'eliminata','eliminate'));
  if(l.lasciate)s.push(pl(l.lasciate,'lasciata così','lasciate così'));
  return`<section class="sec"><h2>Giornata pianificata</h2><p class="note" style="margin-top:0">${esc(s.join(' · ')||'Nessuna modifica.')}</p></section>${planSec(dayPlan(today()))}<div class="mrow" style="margin:0 0 12px"><button type="button" class="btn go" data-act="go" data-to="oggi">Vai a Oggi</button><button type="button" class="btn" data-act="rv" data-v="restart">Ricomincia</button></div>`;
}
function rvAct(v){
  if(v==='start'){rvStart();rvFocus=true;render();return}
  if(v==='restart'){rv=null;render();return}
  if(!rv)return;
  if(v==='back'){let j=rv.i-1;while(j>=0&&!rvOk(rv.ids[j]))j--;if(j>=0){rv.i=j;rv.end=false}rvFocus=true;render();return}
  const id=rvCur();if(!id)return;
  if(v==='skip'){rv.i++;rvFocus=true;render();return}
  if(!ready){toast('Un attimo: sto collegando i dati…');return}
  const T=today(),t=tasks[id],prev={...t},idx=rv.i,pa=rv.acted[id],R=rv;
  const back=()=>{if(rv===R){rv.i=idx;rvMark(id,pa);if(rv.end){rv.end=false;lsSet('agenda:rev','')}rvFocus=true}render()};
  if(v==='lascia'){if(t.d)return;rvMark(id,v);rv.i++;rvFocus=true;render();return}
  if(v==='cambia'){openEdit(id);return}
  if(v==='fatta'){rvMark(id,v);rv.i++;rvFocus=true;complete(id,back);return}
  if(v==='elim'){rvMark(id,v);rv.i++;rvFocus=true;putTask(id,null);toast('Eliminata: '+t.t,()=>{putTask(id,prev,true);back()});return}
  let d=null,msg='';
  if(v==='oggi'){d=T;msg='Spostata a oggi'}
  else if(v==='domani'){d=add(T,1);msg='Spostata a domani'}
  else if(v==='libero'){d=firstFit({id,...t},T,all(),popts());if(!d){toast('Nessun giorno libero nei prossimi 30 giorni');return}msg='Spostata a '+fmtl(d)}
  else if(v==='sett'){d=add(wstart(T),7);msg='Spostata a '+fmtl(d)}
  else if(v==='nodata'){if(!(t.d&&t.d<T)||t.r)return;d='';msg='Data tolta'}
  else if(v==='salta-ric'){if(!t.r||!(t.d&&t.d<T))return;d=skipDate(t,T);msg='Spostata a '+fmtl(d)}
  else return;
  rvMark(id,v);rv.i++;rvFocus=true;
  putTask(id,moveTo(t,d,T),true);render();
  toast(msg,()=>{putTask(id,prev,true);back()});
}
// Keys of the review (only in #pianifica): returns true when the key was used.
const RV_KEYS={o:['oggi'],d:['domani'],l:['libero'],s:['sett'],x:['nodata','lascia'],r:['salta-ric'],f:['fatta'],Delete:['elim'],Backspace:['elim'],ArrowRight:['skip'],' ':['skip'],ArrowLeft:['back']};
function rvKey(e){
  const k=e.key.length===1?e.key.toLowerCase():e.key,onBtn=/^(BUTTON|A)$/.test(e.target.tagName||'');
  if(k==='Escape'){e.preventDefault();location.hash='oggi';return true}
  if(k==='n'){e.preventDefault();return true}               // N does not create a task here
  // A held key repeats: only navigation may repeat, never an action on the next card.
  if(e.repeat&&k!=='ArrowLeft'&&k!=='ArrowRight'&&k!==' '){const u=Object.hasOwn(RV_KEYS,k);if(u)e.preventDefault();return u}
  if(onBtn&&(k===' '||k==='Enter'))return false;            // let a focused button work
  if(!$('#rvt')){
    if(k==='Enter'&&$('#v [data-v="start"]')){e.preventDefault();rvAct('start');return true}
    return false;
  }
  const vs=Object.hasOwn(RV_KEYS,k)?RV_KEYS[k]:null;if(!vs)return false;
  e.preventDefault();
  const v=vs.find(x=>{const b=$(`#v .rv [data-v="${x}"]`);return b&&!b.disabled});
  if(v)rvAct(v);
  return true;
}

/* chrome */
function counts(){
  const T=today(),L=openAll(),W=add(T,6);
  return{late:L.filter(t=>t.d&&t.d<T).length,today:L.filter(t=>t.d===T).length,week:L.filter(t=>t.d&&t.d>T&&t.d<=W).length,nd:L.filter(t=>!t.d).length,doing:L.filter(t=>t.s==='doing').length,open:L.length};
}
function chrome(v){
  const c=counts(),T=today();
  document.body.dataset.view=v;
  $('#kpis').innerHTML=[['In ritardo',c.late,'oggi',1],['Oggi',c.today,'oggi'],['In settimana',c.week,'settimana'],['Senza data',c.nd,'settimana']].map(([l,n,to,hot])=>`<button type="button" class="kpi${hot&&n?' hot':''}" data-act="go" data-to="${to}"><b>${n}</b><span>${l}</span></button>`).join('');
  const cnt={oggi:c.late+c.today,settimana:c.week,bacheca:c.doing,aree:c.open};
  const nv=v==='pianifica'?'oggi':v;
  $('#nav').innerHTML=VIEWS.map(([k,l],i)=>`${i===NMAIN?'<hr>':''}<a href="#${k}"${k===nv?' aria-current="page"':''}>${l}<span>${cnt[k]||''}</span></a>`).join('');
  const inMore=VIEWS.slice(NMAIN).some(x=>x[0]===nv);
  $('#tabs').innerHTML=VIEWS.slice(0,NMAIN).map(([k,l])=>`<a href="#${k}"${k===nv?' aria-current="page"':''}>${l}</a>`).join('')+`<button type="button" class="tmore" id="tmore" data-act="more" aria-expanded="${ui.more}" aria-controls="moremenu"${inMore?' aria-current="page"':''}>Altro</button>`;
  $('#moremenu').innerHTML=VIEWS.slice(NMAIN).map(([k,l])=>`<a href="#${k}"${k===nv?' aria-current="page"':''}>${l}</a>`).join('');
  $('#moremenu').hidden=!ui.more;
  const L=openAll();
  $('#alist').innerHTML=areas.map(a=>`<button type="button" data-act="farea" data-area="${esc(a.id)}" aria-pressed="${f.area===a.id}"><span class="nm"><i class="sq" style="--c:${okColor(a.c)}"></i>${esc(a.name)}</span><span class="n">${L.filter(t=>t.a===a.id).length}</span></button>`).join('');
  $('#vt').textContent=v==='pianifica'?'Pianifica la giornata':VIEWS.find(x=>x[0]===v)[1];
  $('#vd').textContent=long(T);
  $('#kpis').hidden=v==='pianifica'||v==='oggi';
  const showF=!['preferenze','report','pianifica'].includes(v);
  const nf=(f.area?1:0)+(f.pri?1:0),srch=ui.search||!!f.q;
  $('#bfilt').hidden=!showF;$('#bfilt').classList.toggle('on',!!nf);$('#bfilt').setAttribute('aria-expanded',String(showF&&ui.filt));
  $('#nfilt').textContent=nf?' · '+nf:'';
  $('.top').classList.toggle('srch',srch);$('#bsearch').setAttribute('aria-expanded',String(srch));
  $('#fbar').hidden=!showF||!ui.filt;
  if(showF)$('#fbar').innerHTML=`${areas.map(a=>`<button type="button" class="chip" data-act="farea" data-area="${esc(a.id)}" aria-pressed="${f.area===a.id}"><i class="sq" style="--c:${okColor(a.c)}"></i>${esc(a.name)}</button>`).join('')}<button type="button" class="chip" data-act="fpri" aria-pressed="${f.pri}">Solo priorità alta</button>${f.area||f.pri||f.q?'<button type="button" class="chip" data-act="fclear">Azzera filtri</button>':''}`;
  $('#add').hidden=['report','preferenze','archivio','pianifica'].includes(v);
}
function render(){
  cancelDrag();   // a direct render under the finger (rare: e.g. Annulla with a second finger), or a press still waiting: its node is replaced
  const v=view();chrome(v);tickKey=tKey();deferRender=false;
  const ae=document.activeElement,keep=ae&&ae.id==='imp'?{v:ae.value,s:ae.selectionStart,e:ae.selectionEnd}:null;
  $('#v').innerHTML={oggi:vOggi,settimana:vSett,mese:vMese,bacheca:vBacheca,aree:vAree,report:vReport,archivio:vArchivio,preferenze:vPref,pianifica:vPianifica}[v]();
  if(keep&&$('#imp')){const t=$('#imp');t.value=keep.v;t.focus();try{t.setSelectionRange(keep.s,keep.e)}catch(e){}}
  if(rvFocus){rvFocus=false;const h=$('#rvt');h&&h.focus()}
  if(calFocus){const f=calFocus;calFocus='';const el=f==='grid'?$(`#v .mdn[data-d="${cal.sel}"]`):$('#mdh');
    if(el&&f==='panel'){const w=$('#v .mwrap');   // small screens: the sticky grid covers the panel title, bring it just below
      if(w&&getComputedStyle(w).position==='sticky'){const dy=el.getBoundingClientRect().top-w.getBoundingClientRect().bottom-8;if(dy<0||dy>innerHeight/2)scrollBy(0,dy)}
      el.focus({preventScroll:true})}
    else el&&el.focus()}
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
function complete(id,onUndo){
  const t=tasks[id];if(!t)return;const prev={...t};let nid=null,nt=null;
  if(t.done){putTask(id,{...t,done:false,dt:null});return}
  if(t.r){
    const cand=nextId(id);
    if(tasks[cand])nt=tasks[cand];               // already created (e.g. on another device): reuse it
    else{nid=cand;nt={...t,d:nextDate(t,today()),done:false,dt:null,c:Date.now(),s:'todo',sub:t.sub.map(x=>({...x,k:false}))};putTask(nid,nt,true)}
  }
  putTask(id,{...t,done:true,dt:Date.now()});
  toast(nt?`Fatta · prossima: ${fmt(nt.d)}`:'Fatta: '+t.t,()=>{putTask(id,prev,!!nid);if(nid)putTask(nid,null);onUndo&&onUndo()});
}
function setStatus(id,s){
  const t=tasks[id];if(!t)return;
  if(s==='done'){if(!t.done)complete(id);return}
  putTask(id,{...t,s,done:false,dt:null});
}
function setDay(id,v){const t=tasks[id];if(!t||v==='')return;const T=today();
  if(v==='pick'){openEdit(id);setTimeout(()=>{const d=$('#ed');d&&d.focus()},40);return}
  if(v==='none'){if(t.r){toast('Le attività che si ripetono hanno sempre una data');return}if(t.k==='app'){toast('Un appuntamento ha bisogno di una data');return}
    putTask(id,{...moveTo(t,'',T),tm:''});return}
  putTask(id,moveTo(t,add(T,+v),T))}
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
  $('#ek').value=t.k||'';ekSync();
  esub=t.sub.map(x=>({...x}));drawSub();$('#esubn').value='';
  $('#dlg').hidden=false;setTimeout(()=>$('#et').focus(),30);
}
function ekSync(){const app=$('#ek').value==='app';$('#eel').textContent=app?'Durata':'Tempo stimato';$('#eknote').hidden=!(app&&!$('#etm').value)}
const closeEdit=()=>{$('#dlg').hidden=true;editId=null;editNew=false;scheduleRender()};
function readEdit(base){
  syncSub();
  return{...base,t:$('#et').value.trim().slice(0,300),a:$('#ea').value,s:$('#es').value,pr:+$('#ep').value,d:okDate($('#ed').value),tm:okTime($('#etm').value),est:+$('#ee').value||0,r:Object.hasOwn(RECS,$('#er').value)?$('#er').value:'',wf:$('#ewf').value.trim().slice(0,80),k:$('#ek').value==='app'?'app':'',sub:esub.filter(s=>s.x.trim()).slice(0,40),n:$('#en').value.slice(0,4000)};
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
  if(!v){$('#hint').textContent='Scrivi in linguaggio naturale: domani, ven, 12/12, alle 15, dalle 10 alle 11, 30m, 1 ora, ogni settimana, #area, !';return}
  const r=parse(v),d=r.d!==null?r.d:($('#qd').value||defDay()),pr=r.pr!==null?r.pr:+$('#qp').value,p=[fmt(d)+(r.tm?' '+r.tm+(r.est?'–'+hhmm(toMin(r.tm)+r.est):''):''),areaOf(r.a||$('#qa').value).name];
  if(r.k)p.push('appuntamento');
  if(pr)p.push('priorità '+PRI[pr].toLowerCase());if(r.est)p.push(fmin(r.est));if(r.r)p.push('↻ '+RECS[r.r].toLowerCase());
  $('#hint').textContent='→ '+p.join(' · ');
}
function quickDraft(){
  const r=parse($('#q').value),d=r.d!==null?r.d:($('#qd').value||defDay());
  return norm({t:r.t.trim(),a:r.a||$('#qa').value,d,tm:r.tm||'',pr:r.pr!==null?r.pr:+$('#qp').value,est:r.est||0,r:r.r||'',k:r.k||'',s:'todo',c:Date.now()});
}
const csvq=s=>'"'+String(s??'').replace(/"/g,'""')+'"';
function exportJSON(){return JSON.stringify({app:'agenda',v:3,esportato:new Date().toISOString(),cap,wh,areas,tasks},null,1)}
function exportCSV(){
  const H=['Titolo','Area','Stato','Priorità','Data','Ora','Tipo','Stima (min)','Ripetizione','Checklist','Completata il','Note'];
  const rows=all().sort(sortT).map(t=>[t.t,areaOf(t.a).name,t.done?'Fatta':ST[t.s],PRI[t.pr],t.d,t.tm,KIND[t.k]||KIND[''],t.est||'',t.r?RECS[t.r]:'',t.sub.map(s=>(s.k?'[x] ':'[ ] ')+s.x).join(' | '),t.dt?ymd(new Date(t.dt)):'',t.n]);
  return[H,...rows].map(r=>r.map(csvq).join(';')).join('\n');
}
function copyText(text,sel='#imp'){
  const done=()=>toast('Copiato negli appunti');
  try{navigator.clipboard.writeText(text).then(done,()=>fallback(text,sel))}catch(e){fallback(text,sel)}
}
// The backup box receives the text; any other box (the calendar link) is only selected, never rewritten.
function fallback(text,sel='#imp'){
  if(sel==='#imp'){const ta=$('#imp');if(ta){ta.value=text;ta.focus();ta.select()}}
  else{const el=$(sel);if(el){el.focus();el.select()}}
  toast('Copia manualmente dal riquadro selezionato');
}
async function doImport(){
  let j;try{j=JSON.parse($('#imp').value)}catch(e){toast('Il testo non è un JSON valido');return}
  const src=j&&j.tasks&&typeof j.tasks==='object'?j.tasks:null;if(!src){toast('Nessuna attività trovata nel backup');return}
  const ids=Object.keys(src).filter(k=>/^[A-Za-z0-9_\-.~:@+]{1,120}$/.test(k)&&k!=='.'&&k!=='..').slice(0,5000);
  const a=(j.areas||[]).map(cleanArea).filter(Boolean);
  if(a.length){for(const x of a)if(!areas.some(y=>y.id===x.id))areas.push(x)}
  if(typeof j.cap==='number')cap=num(j.cap,1,16,cap);
  if(j.wh&&typeof j.wh==='object')wh=cleanWh(j.wh);   // v2 backups have no wh: keep the current one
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
  else if(act==='fclear'){f={q:'',area:'',pri:false};ui.search=false;ui.filt=false;$('#search').value='';render()}
  else if(act==='delarea')delArea(b.dataset.area);
  else if(act==='color'){areas=areas.map(x=>x.id===b.dataset.area?{...x,c:okColor(b.dataset.c)}:x);putProfile()}
  else if(act==='purge'){if(!oldArm){oldArm=true;render();return}oldArm=false;const lim=Date.now()-90*864e5;for(const[k,t]of Object.entries(tasks))if(t.done&&t.dt&&t.dt<lim)putTask(k,null,true);render();toast('Archivio ripulito')}
  else if(act==='cpjson')copyText(exportJSON());
  else if(act==='cpcsv')copyText(exportCSV());
  else if(act==='import'){impText=$('#imp').value;if(!impText.trim()){toast('Incolla prima il backup');return}if(!impArm){impArm=true;render();return}doImport()}
  else if(act==='syncnow'){Sync.syncNow();toast('Sincronizzazione avviata')}
  else if(act==='logout'){if(!outArm){outArm=true;render();return}outArm=false;logout()}
  else if(act==='pmode'){omode=omode==='list'?'plan':'list';lsSet('agenda:oggi-vista',omode);render();scrollTo(0,0)}
  else if(act==='more'){setMore(!ui.more)}
  else if(act==='pnext'){const d=okDate(b.dataset.d),t=id&&tasks[id];if(!d||!t)return;const prev={...t},n=moveTo(t,d,today());if(putTask(id,n)===false)return;toast('Spostata a '+fmtl(d),undoMove(id,n,prev))}
  else if(act==='pnextall')moveAllOver();
  else if(act==='rv')rvAct(b.dataset.v);
  else if(act==='mday'){const d=okDate(b.dataset.d);if(!d)return;cal.sel=d;cal.m=d.slice(0,7);calFocus=e.detail===0?'panel':'';render()}
  else if(act==='cmon'){const n=+b.dataset.n,T=today();calInit();if(n===0){cal.m=T.slice(0,7);cal.sel=T}else{cal.m=addMonth(cal.m,n>0?1:-1);cal.sel=cal.m===T.slice(0,7)?T:cal.m+'-01'}calFocus='grid';render()}
  else if(act==='feed')feedAct(b.dataset.v);
});
// Desktop browsers fire change on every typed segment of a time field (and activeElement
// blinks between segments): track focus with focusin/focusout and save when the field is left.
const WHT=['whs','whe','wbs','wbe'];let whFocus=null;
document.addEventListener('focusin',e=>{if(WHT.includes(e.target.id))whFocus=e.target});
document.addEventListener('focusout',e=>{const s=e.target;if(s!==whFocus)return;whFocus=null;if(s.dataset.dirty){delete s.dataset.dirty;setWh()}});
document.addEventListener('change',e=>{
  const s=e.target;
  if(s.matches('select[data-act=move]'))setDay(s.closest('[data-id]').dataset.id,s.value);
  else if(s.matches('select[data-act=status]'))setStatus(s.closest('[data-id]').dataset.id,s.value);
  else if(s.matches('select[data-act=pm]')){const v=s.value,li=s.closest('[data-id]');s.value='';if(li)pmAct(li.dataset.id,v)}
  else if(WHT.includes(s.id)){if(s===whFocus)s.dataset.dirty='1';else setWh()}
  else if(s.id==='wbon')setWh();
  else if(s.id==='ek'||s.id==='etm')ekSync();
  else if(s.matches('input[data-rename]')){const n=s.value.trim().slice(0,40);if(n){areas=areas.map(x=>x.id===s.dataset.rename?{...x,name:n}:x);putProfile()}else render()}
  else if(s.id==='capsel'){cap=num(+s.value,1,16,6);putProfile()}
  else if(s.id==='es')$('#ewfl').hidden=s.value!=='wait';
  else if(s.matches('#esub [data-si]')){const x=esub[+s.dataset.si];if(x)x.k=s.checked}
  else if(s.id==='feedtodos')feedTodosSet(s.checked);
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

/* drag and drop of dates and times (dnd.js, Pointer Events): every drop goes through dropPatch() then putTask() */
const dropMemo=new Map();
function resolveDrop(id,el,x){
  const t=tasks[id];if(!t)return{why:"L'attività è cambiata su un altro dispositivo"};
  const tg=readDrop(el&&el.dataset);let frac=0;
  if(tg&&tg.type==='time'&&tg.e!=null){const r=el.getBoundingClientRect();frac=r.width?(x-r.left)/r.width:0}
  const key=tg&&tg.type==='rel'&&tg.rel==='free'?'free':'';
  if(key&&dropMemo.has(key))return dropMemo.get(key);             // firstFit only once per drag
  const r=dropPatch({id,...t},tg,{today:today(),nowMin:nowMin(),frac,tasks:all(),opts:popts()});
  if(key)dropMemo.set(key,r);return r;
}
function dropLabel(r){
  if(!r.n)return r.why||'';
  const T=today(),n=r.n;
  if(r.kind==='none')return'→ Senza data';
  if(r.kind==='time')return`Alle ${hhmm(r.m)}`+(r.d!==T?` · ${fmt(r.d)}`:'');
  const k='v|'+n.id+'|'+r.d;let v=dropMemo.get(k);if(v===undefined){v=verdict(n,all(),popts());dropMemo.set(k,v)}
  return`→ ${fmt(r.d)}`+(n.k==='app'&&n.tm?` alle ${n.tm}`:'')+(v==='over'?' · non ci sta':v==='overlap'?' · si sovrappone':v==='ok'&&n.k!=='app'?' · ci sta':'');
}
function moveMsg(prev,r){
  const T=today(),app=prev.k==='app',on=r.d&&r.d!==T?' · '+fmtl(r.d):'';
  const m=r.kind==='none'?'Data tolta'
    :r.kind==='time'?(app?'Appuntamento alle ':'Fissata alle ')+hhmm(r.m)+on
    :(app?'Appuntamento spostato a ':'Spostata a ')+fmtl(r.d);
  return m+seriesNote(prev,r);
}
function applyMove(id,r){
  const prev={...tasks[id]},{id:_,...n}=r.n;
  if(view()==='mese'&&r.d)cal.flash=r.d;
  if(putTask(id,n)===false)return;
  toast(moveMsg(prev,r),undoMove(id,n,prev));
}
function fillDock(info){
  const t=tasks[info.id]||{};let h='<div class="dk" data-drop="d1">Domani</div>';
  if(t.k!=='app')h+='<div class="dk" data-drop="free">Primo giorno libero</div>';
  if(t.k!=='app'&&!t.r)h+='<div class="dk" data-drop="none">Senza data</div>';
  $('#dock').innerHTML=h;                                          // fixed texts only, no DB data
}
// Auto-scroll band: below the sticky month grid (small screens) and above the dock / tab bar.
// getClientRects() and not offsetParent: both bars are position:fixed (offsetParent is always null).
function dndInsets(p){
  const w=$('#v .mwrap'),top=w&&getComputedStyle(w).position==='sticky'?Math.max(0,w.getBoundingClientRect().bottom):0;
  // From 900px the dock is a small column at the bottom right, not a full-width bar: not an edge.
  let bottom=innerHeight;for(const b of [innerWidth<900&&$('#dock'),$('#tabs')])if(b&&b.getClientRects().length)bottom=Math.min(bottom,b.getBoundingClientRect().top);
  if(p&&p.tgt&&p.tgt.closest('#dock'))bottom=Infinity;   // pointing at a dock entry (column from 900px): never scroll under it
  return{top,bottom};
}
// Called once at load (not after sign-in): dnd.js registers its non-passive touchmove listener
// before any touch starts, which iOS needs to block scrolling during a drag.
initDnd({
  accept(src){const li=src.closest('[data-id]'),id=li&&li.dataset.id,t=id&&tasks[id];return ready&&t&&!t.done?{id,title:t.t||'Senza titolo'}:null},
  start(info){dropMemo.clear();fillDock(info)},
  end(){dropMemo.clear();if(deferRender){deferRender=false;scheduleRender()}},
  judge(info,el,p){if(el&&el.dataset.id===info.id)return{ok:false,same:true,text:'È già qui'};   // own timeline row (proposed time): ⋯ → «Fissa alle» fixes it
    const r=resolveDrop(info.id,el,p.x);return{ok:!!r.n,same:!!r.same,text:dropLabel(r)||'Rilascia su un giorno'}},
  drop(info,el,p){dropMemo.clear();const r=resolveDrop(info.id,el,p.x);if(r.n)applyMove(info.id,r)},   // data read again at the drop
  insets:dndInsets,
});

$('#add').addEventListener('submit',e=>{
  e.preventDefault();const t=quickDraft();if(!t.t){$('#q').focus();return}
  if(putTask(gen(),t)===false)return;
  $('#q').value='';$('#qd').value='';$('#qp').value='0';hint();$('#q').focus();
});
$('#qmore').addEventListener('click',()=>{const d=quickDraft();openEdit(null,d)});
$('#q').addEventListener('input',hint);['#qa','#qd','#qp'].forEach(s=>$(s).addEventListener('change',hint));
$('#search').addEventListener('input',e=>{f.q=e.target.value.trim().toLowerCase();render()});
// Search: a button on the phone (the field stays open while it holds text); always visible on a wide screen.
function openSearch(){ui.search=true;render();const s=$('#search');s.focus();try{s.select()}catch(e){}}
$('#bsearch').addEventListener('click',()=>{if(ui.search||f.q){ui.search=false;f.q='';$('#search').value='';render();$('#bsearch').focus()}else openSearch()});
$('#search').addEventListener('keydown',e=>{if(e.key==='Escape'&&innerWidth<900){e.preventDefault();ui.search=false;f.q='';e.target.value='';render();$('#bsearch').focus()}});
$('#bfilt').addEventListener('click',()=>{ui.filt=!ui.filt;render()});
// «Altro» (Report, Archivio, Preferenze) on the phone tabs.
function setMore(on){ui.more=on;if(on)$('#toast').hidden=true;$('#moremenu').hidden=!on;const b=$('#tmore');if(b)b.setAttribute('aria-expanded',String(on));if(on){const a=$('#moremenu a');a&&a.focus()}}
document.addEventListener('click',e=>{if(ui.more&&(!e.target.closest('#moremenu,#tmore')||e.target.closest('#moremenu a')))setMore(false)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&ui.more){setMore(false);const b=$('#tmore');b&&b.focus()}});
// Quick add: one line; area, date, priority and the hint appear while it is in use.
const addEl=$('#add'),addBusy=()=>!!($('#q').value.trim()||$('#qd').value||$('#qp').value!=='0');
addEl.addEventListener('focusin',()=>addEl.classList.add('open'));
const foldAdd=()=>{if(!addEl.contains(document.activeElement)&&!addBusy())addEl.classList.remove('open')};
addEl.addEventListener('focusout',()=>setTimeout(foldAdd,200));
$('#esubadd').addEventListener('click',()=>{const v=$('#esubn').value.trim();if(!v)return;syncSub();esub.push({x:v.slice(0,200),k:false});drawSub();$('#esubn').value='';$('#esubn').focus()});
$('#esubn').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();$('#esubadd').click()}});
$('#esub').addEventListener('click',e=>{const b=e.target.closest('[data-sd]');if(b){syncSub();esub.splice(+b.dataset.sd,1);drawSub()}});
$('#ef').addEventListener('submit',e=>{
  e.preventDefault();
  if(editNew){const t=readEdit(norm({c:Date.now()}));if(!t.t)return;if(putTask(gen(),t)===false)return;$('#q').value='';hint();closeEdit();foldAdd();return}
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
  if(dragging())return;                        // Esc during a drag is handled by dnd.js (capture phase)
  if(document.body.dataset.state!=='app')return;
  if(e.key==='Escape'&&!$('#dlg').hidden){closeEdit();return}
  const tag=(e.target.tagName||'').toLowerCase();
  if(['input','textarea','select'].includes(tag)||e.metaKey||e.ctrlKey||e.altKey||!$('#dlg').hidden)return;
  if(view()==='pianifica'&&rvKey(e))return;
  if(mKey(e))return;
  if(e.key==='n'||e.key==='N'){if($('#add').hidden)location.hash='oggi';e.preventDefault();setTimeout(()=>$('#q').focus(),0)}
  else if(e.key==='p'||e.key==='P'){e.preventDefault();location.hash='pianifica'}
  else if(e.key==='/'){e.preventDefault();openSearch()}
  else if(e.key==='m'||e.key==='M'){e.preventDefault();location.hash='mese'}
  else if(/^[1-8]$/.test(e.key)){location.hash=VIEWS[+e.key-1][0]}
});
// Keys of the month view: T anywhere in it; arrows and PageUp/PageDown only with the focus on a day.
function mKey(e){
  if(view()!=='mese')return false;
  if(e.key==='t'||e.key==='T'){e.preventDefault();const T=today();cal.m=T.slice(0,7);cal.sel=T;calFocus='grid';render();return true}
  if(!(e.target.classList&&e.target.classList.contains('mdn')))return false;
  calInit();
  const k=e.key,st={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[k];let d='';
  if(st)d=add(cal.sel,st);
  else if(k==='PageUp'||k==='PageDown'){const m=addMonth(cal.m,k==='PageUp'?-1:1),last=+add(addMonth(m,1)+'-01',-1).slice(8);d=`${m}-${pad(Math.min(+cal.sel.slice(8),last))}`}
  if(!d)return false;
  e.preventDefault();cal.sel=d;cal.m=d.slice(0,7);calFocus='grid';render();return true;
}
addEventListener('hashchange',()=>{
  areaArm=null;oldArm=false;impArm=false;outArm=false;feedArm='';ui.more=false;ui.filt=false;
  if(view()==='preferenze'&&feed.st!=='load')feed.st='idle';   // the feed may have changed on another device: read it again
  if(view()==='pianifica'&&rv&&(rv.end||rv.day!==today()))rv=null;   // a finished or old review starts again from the intro
  if(document.body.dataset.state==='app')render();scrollTo(0,0);
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&document.body.dataset.state==='app'){if(view()==='preferenze'&&feed.st!=='load')feed.st='idle';scheduleRender()}});
// A render put off by scheduleRender runs once the field is left (after the change/focusout handlers).
const runDeferred=()=>{if(deferRender)setTimeout(()=>{if(deferRender){deferRender=false;scheduleRender()}},0)};
document.addEventListener('focusout',runDeferred);document.addEventListener('change',runDeferred);
// Keeps date, "now" line and plan current (also past midnight), never while a select, field or dialog is open.
setInterval(()=>{
  if(dragging())return;
  if(document.hidden||document.body.dataset.state!=='app'||!$('#dlg').hidden)return;
  if(!['oggi','pianifica','settimana','mese'].includes(view()))return;
  if(tKey()===tickKey)return;
  const ae=document.activeElement;if(ae&&$('#v').contains(ae)&&/^(SELECT|INPUT|TEXTAREA)$/.test(ae.tagName))return;
  if(rv&&rv.day!==today())rv=null;
  if(ae&&ae.id==='rvt')rvFocus=true;
  render();
},30e3);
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
async function logout(){await Sync.signOut();areas=DEF.slice();cap=6;tasks={};wh=cleanWh();rv=null;f={q:'',area:'',pri:false};cal={m:'',sel:'',flash:''};feed={st:'idle',tok:'',todos:false,msg:''};feedArm='';ui={search:false,filt:false,more:false};$('#search').value='';location.hash='';showLogin('Sei uscito da questo dispositivo.')}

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
