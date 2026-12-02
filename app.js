/* TOEIC 785 — application hors ligne. Toutes les données restent sur le téléphone (localStorage). */
'use strict';
const L = window.LESSONS || [], VOC = window.VOCAB || [], LST = window.LISTEN || [];
const KEY = 'toeic785:v1', PASS = 0.7, NEW_WORDS = 20, REVIEW_WORDS = 20, MASTER = 5, INTERVALS = [0, 1, 2, 4, 7, 14];
const START_L = 350, START_R = 250, GOAL = 785;
const MONTHS = ['janv.','févr.','mars','avr.','mai','juin','juil.','août','sept.','oct.','nov.','déc.'];
const DAYS = ['Dimanche','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi'];
const DAYS1 = ['D','L','M','M','J','V','S'];

/* ---------- état ---------- */
function blank(){ return {v:1, start:today(), done:{}, les:{}, voc:{}, custom:[], errs:[], tests:[], vhist:[], recaps:[], lis:{}, log:[], set:{audio:false, rate:'normal'}}; }
let S = load();
function load(){ try{ const s = JSON.parse(localStorage.getItem(KEY)); if(s && s.v===1){ const b=Object.assign(blank(), s); b.set=Object.assign(blank().set, s.set||{}); return b; } }catch(e){} return blank(); }
function save(){ try{ localStorage.setItem(KEY, JSON.stringify(S)); }catch(e){ note("Impossible d'enregistrer : la mémoire du téléphone est peut-être pleine."); } }
function today(){ const d=new Date(); return Math.floor((d.getTime() - d.getTimezoneOffset()*60000)/86400000); }
function dateOf(i){ return new Date(i*86400000 + new Date().getTimezoneOffset()*60000 + 12*3600000); }
function fmt(i){ const d=dateOf(i); return d.getDate()+' '+MONTHS[d.getMonth()]; }
function esc(t){ return String(t).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function shuffle(a){ a=a.slice(); for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
function pct(s,n){ return n? Math.round(100*s/n) : 0; }
function need(n){ return Math.ceil(PASS*n - 1e-9); }
function logRes(k, s, n){ if(n>0){ S.log.push({d:today(), k, s, n}); } }

/* ---------- voix (prononciation et écoute) ---------- */
const TTS = {
  ok: 'speechSynthesis' in window,
  voices(){ return this.ok ? speechSynthesis.getVoices().filter(v=>/^en[-_]US/i.test(v.lang)) : []; },
  pick(i){ const v=this.voices(); if(!v.length) return null;
    const pref = v.filter(x=>/(Samantha|Alex|Ava|Allison|Tom|Nicky|Aaron|Google US)/i.test(x.name));
    const pool = pref.length>=2 ? pref : v; return pool[i % pool.length]; },
  say(text, opts={}){
    if(!this.ok){ note("La voix n'est pas disponible sur cet appareil."); return; }
    if(!opts.queue) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang='en-US'; u.rate = S.set.rate==='slow' ? 0.72 : 0.95; const v=this.pick(opts.voice||0); if(v) u.voice=v;
    if(opts.onend) u.onend=opts.onend;
    speechSynthesis.speak(u);
  },
  seq(parts, done){ speechSynthesis.cancel(); parts.forEach((p,i)=>this.say(p.t, {queue:true, voice:p.v, onend: i===parts.length-1 ? done : null})); },
};
if(TTS.ok) speechSynthesis.onvoiceschanged = ()=>{};
function looksEnglish(t){ const s=t.replace(/<[^>]+>/g,' '); return !/[éèàùçêâîôû]|\b(le|la|les|des|une|pas|avec|pour|est|dans|qui|sur|ou|et)\b/i.test(s) && /[a-z]{3}/i.test(s); }
function plain(h){ const d=document.createElement('div'); d.innerHTML=h; d.querySelectorAll('i').forEach(x=>x.remove()); return d.textContent.replace(/\s+/g,' ').trim(); }
let SAYQ = [];
function sayIdx(i){ TTS.say(SAYQ[i]); }

/* ---------- planning : 1 jour grammaire, 1 jour vocabulaire, le dimanche récap ---------- */
function dayType(i){
  if(dateOf(i).getDay()===0) return 'recap';
  let k=0; for(let d=S.start; d<i; d++) if(dateOf(d).getDay()!==0) k++;
  return k%2===0 ? 'gram' : 'voc';
}
function missedDays(){ const t=today(), out=[]; for(let d=Math.max(S.start, t-14); d<t; d++){ if(!S.done[d]) out.push(d); } return out; }
function markDone(day, type){ if(day==null) return; if(!S.done[day]) S.done[day] = {type, at:today()}; save(); }
function status(){ const m=missedDays().length; return m===0 ? {ok:true, txt:'À jour'} : {ok:false, txt:'En retard de '+m+' jour'+(m>1?'s':'')}; }
function nextLesson(){ return L.find(l=>!(S.les[l.id] && S.les[l.id].ok)) || null; }
function allValidated(){ return L.length>0 && L.every(l=>S.les[l.id] && S.les[l.id].ok); }
const TYPE_TXT = {gram:'Grammaire', voc:'Vocabulaire', recap:'Récap'};

/* ---------- estimation du score ---------- */
function weekOf(d){ return Math.floor((d+3)/7); }           // semaines du lundi au dimanche
function weekStart(w){ return w*7-3; }
// une semaine ne peut pas faire bouger l'estimation de plus de 40 points : on progresse rarement plus vite
function clampStep(raw, prev){ const v=0.6*Math.min(495,Math.max(5,raw))+0.4*prev; return Math.max(prev-40, Math.min(prev+40, v)); }
function estimates(){
  const t=today(), w0=weekOf(S.start), w1=weekOf(t), out=[];
  let prevL=START_L, prevR=START_R, offL=0, offR=0;
  for(let w=w0; w<=w1; w++){
    const ent=S.log.filter(x=>weekOf(x.d)===w), sum=k=>ent.filter(x=>x.k===k).reduce((a,x)=>[a[0]+x.s,a[1]+x.n],[0,0]);
    const g=sum('g'), v=sum('v'), l=sum('l');
    let R=prevR, L_=prevL, hasR=false, hasL=false;
    if(g[1]+v[1]>=10){
      const acc = g[1]&&v[1] ? 0.65*g[0]/g[1] + 0.35*v[0]/v[1] : (g[1] ? g[0]/g[1] : v[0]/v[1]);
      R = clampStep(5 + 490*acc + offR, prevR); hasR=true;
    }
    if(l[1]>=10){ L_ = clampStep(5 + 490*(l[0]/l[1]) + offL, prevL); hasL=true; }
    const test = S.tests.filter(x=>weekOf(x.d)===w).at(-1);
    if(test){ offR += test.r - R; offL += test.l - L_; R=test.r; L_=test.l; }
    R=Math.round(R/5)*5; L_=Math.round(L_/5)*5;
    out.push({w, L:L_, R, T:L_+R, test:!!test, data:hasR||hasL});
    prevL=L_; prevR=R;
  }
  return out;
}
function chartSVG(est){
  const W=340, H=170, pl=34, pr=10, pt=12, pb=24, n=Math.max(est.length,2);
  const lo=Math.min(500, ...est.map(e=>e.T))-20, hi=Math.max(850, ...est.map(e=>e.T))+20;
  const x=i=>pl+(W-pl-pr)*i/(n-1), y=v=>pt+(H-pt-pb)*(1-(v-lo)/(hi-lo));
  const pts=[{T:START_L+START_R}].concat(est);
  const nn=Math.max(pts.length,2), X=i=>pl+(W-pl-pr)*i/(nn-1);
  let g='';
  [600,700,800].forEach(v=>{ if(v>lo&&v<hi) g+=`<line x1="${pl}" x2="${W-pr}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="0" y="${y(v)+4}">${v}</text>`; });
  g+=`<line x1="${pl}" x2="${W-pr}" y1="${y(GOAL)}" y2="${y(GOAL)}" stroke="var(--v)" stroke-dasharray="5 4" stroke-width="1.5"/><text x="${W-pr-62}" y="${y(GOAL)-6}" style="fill:var(--v);font-weight:700">objectif 785</text>`;
  g+=`<polyline fill="none" stroke="var(--g)" stroke-width="2.5" stroke-linejoin="round" points="${pts.map((p,i)=>X(i)+','+y(p.T)).join(' ')}"/>`;
  pts.forEach((p,i)=>{ g+=`<circle cx="${X(i)}" cy="${y(p.T)}" r="${p.test?5:3.5}" fill="${p.test?'var(--v)':'var(--g)'}"/>`; });
  g+=`<text x="${pl}" y="${H-6}">départ</text><text x="${W-pr}" y="${H-6}" text-anchor="end">cette semaine</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Évolution du score estimé par semaine">${g}</svg>`;
}

/* ---------- vocabulaire ---------- */
function head(en){ return en.split(/\s*[\(\/,]|\s+→/)[0].trim(); }
function vkey(en){ return norm(head(en)).replace(/\s+/g,' '); }
let _W=null;
function allWords(){
  if(_W && _W.n===S.custom.length) return _W.list;
  const seen=new Set(), out=[];
  for(const w of S.custom.concat(VOC)){ const k=vkey(w.en); if(!k||seen.has(k)) continue; seen.add(k); out.push(Object.assign({k}, w)); }
  const rank = w => w.src==='toeic' ? 1 : 0;
  _W={n:S.custom.length, list:out.sort((a,b)=>rank(a)-rank(b))}; return _W.list;
}
function norm(t){
  t = String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[’']/g,"'")
    .replace(/\(.*?\)/g,' ').replace(/[^a-z' -]/g,' ').replace(/\s+/g,' ').trim();
  let p; do{ p=t; t=t.replace(/^(le|la|les|un|une|des|du|de|se|faire|etre|to) /,'').replace(/^(l'|s'|d')/,'').trim(); }while(t!==p);
  return t;
}
function variants(fr){ return fr.replace(/\(.*?\)/g,' ').split(/[,;\/]| ou /).map(norm).filter(Boolean); }
function lev(a,b){ const m=[...Array(b.length+1).keys()]; for(let i=1;i<=a.length;i++){ let prev=m[0]; m[0]=i;
  for(let j=1;j<=b.length;j++){ const t=m[j]; m[j]=Math.min(m[j]+1,m[j-1]+1,prev+(a[i-1]===b[j-1]?0:1)); prev=t; } } return m[b.length]; }
function isRight(ans, fr){
  const a=norm(ans); if(!a) return false;
  return variants(fr).some(v=>{
    if(a===v) return true;
    const tol = v.length>=9 ? 2 : (v.length>=5 ? 1 : 0);
    if(lev(a,v)<=tol) return true;
    if(a.length>=6 && v.startsWith(a)) return true;
    if(a.length>=4 && (v.split(' ').includes(a) || (v.length>=4 && a.split(' ').includes(v)))) return true;
    return false;
  });
}
function vp(k){ return S.voc[k]; }
function vocabCounts(){
  const t=today(), W=allWords(); let master=0, wrong=0, due=0, fresh=0;
  for(const w of W){ const p=vp(w.k); if(!p){fresh++; continue;} if(p.b>=MASTER) master++; else if(p.b===0) wrong++; else if(p.due<=t) due++; }
  return {total:W.length, master, wrong, due, fresh};
}
function pickVocab(mode){
  const t=today(), W=allWords();
  const wrong=W.filter(w=>vp(w.k) && vp(w.k).b===0).sort((a,b)=>vp(b.k).ko-vp(a.k).ko);
  if(mode==='errors') return wrong.slice(0, 40);
  const due=W.filter(w=>vp(w.k) && vp(w.k).b>0 && vp(w.k).b<MASTER && vp(w.k).due<=t).sort((a,b)=>vp(a.k).due-vp(b.k).due);
  const fresh=W.filter(w=>!vp(w.k));
  const rev=wrong.concat(due).slice(0, REVIEW_WORDS);
  let list=rev.concat(fresh.slice(0, NEW_WORDS + (REVIEW_WORDS-rev.length)));
  const N=NEW_WORDS+REVIEW_WORDS;
  if(list.length<N){ const rest=W.filter(w=>vp(w.k) && !list.includes(w)).sort((a,b)=>vp(a.k).due-vp(b.k).due); list=list.concat(rest.slice(0,N-list.length)); }
  return {list, nNew:list.filter(w=>!vp(w.k)).length, nWrong:list.filter(w=>vp(w.k)&&vp(w.k).b===0).length};
}
function recordWord(w, ok){
  const p = vp(w.k) || {b:0, due:today(), ok:0, ko:0};
  if(ok){ p.ok++; p.b=Math.min(MASTER,p.b+1); } else { p.ko++; p.b=0; }
  p.due = today()+INTERVALS[p.b]; S.voc[w.k]=p;
  if(!ok) logErr({kind:'v', en:w.en, fr:w.fr});
  save();
}
function logErr(e){ e.d=today(); S.errs.push(e); if(S.errs.length>600) S.errs=S.errs.slice(-600); }

/* ---------- navigation ---------- */
let TAB='home', SUB=null, CTX={};
const V = () => document.getElementById('view');
function go(tab){ if(TTS.ok) speechSynthesis.cancel(); TAB=tab; SUB=null; CTX={}; render(); window.scrollTo(0,0); }
function open(sub, ctx){ if(TTS.ok) speechSynthesis.cancel(); SUB=sub; CTX=ctx||{}; render(); window.scrollTo(0,0); }
function render(){
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on', b.dataset.tab===TAB));
  document.querySelector('nav').classList.toggle('hide', !!(SUB && ['quiz','vsession','lsession'].includes(SUB)));
  SAYQ=[];
  V().innerHTML = (SUB ? SUBS[SUB] : TABS[TAB])();
  const inp=document.getElementById('vans'); if(inp && !CTX.answered) setTimeout(()=>inp.focus(), 60);
}
const ic = (p, s=22) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const I = {
  book: ic('<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/><path d="M9 7h6"/>'),
  words: ic('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15l2.5-6 2.5 6M7.8 13h3.4M15 9v6M15 12h3"/>'),
  ear: ic('<path d="M6 9a6 6 0 1 1 12 0c0 4-4 5-4 9a3 3 0 0 1-6 0"/><path d="M9 9a3 3 0 0 1 6 0"/>'),
  loop: ic('<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16"/><path d="M20 20v-4h-4"/>'),
  check: ic('<path d="M5 12l5 5 9-10"/>', 18),
  lock: ic('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 16),
  arrow: ic('<path d="M5 12h14M13 6l6 6-6 6"/>', 20),
  spk: ic('<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>', 20),
  play: ic('<path d="M7 4l13 8-13 8z" fill="currentColor"/>', 38),
};
const back = (label) => `<button class="back" onclick="SUB=null;render()">‹ ${esc(label)}</button>`;
function sayBtn(text, cls=''){ SAYQ.push(text); return `<button class="icon ${cls}" aria-label="Écouter" onclick="sayIdx(${SAYQ.length-1})">${I.spk}</button>`; }

/* ---------- onglet Aujourd'hui ---------- */
function sessionInfo(type, day){
  if(type==='gram'){
    const l=nextLesson();
    if(!l) return allValidated() ? {c:'g', icon:I.loop, kick:'Révision générale', title:'16 questions de toutes les leçons', sub:'Tes points faibles en premier', act:`startGeneral(${day})`} : null;
    const st=S.les[l.id], a=st&&st.att.length?st.att.at(-1):null;
    return {c:'g', icon:I.book, kick:`Leçon ${l.id} sur ${L.length}`, title:l.title, sub: a?`Dernier essai : ${a.s}/${a.n} · pas encore validée`:'Cours, exemples puis quiz de 8 questions', act:`open('lesson',{id:${l.id},day:${day}})`};
  }
  if(type==='voc') return {c:'v', icon:I.words, kick:'Vocabulaire', title:'40 mots', sub:'20 nouveaux et 20 à revoir', act:`startVocab('daily',${day})`};
  return {c:'l', icon:I.loop, kick:'Récap du dimanche', title:'Tout depuis la leçon 1', sub:'Les règles vues, puis 15 questions · 30 min', act:`open('recapintro',{day:${day}})`};
}
function whenTxt(day){ const t=today(); return day===t-1?'Hier':day===t-2?'Avant-hier':DAYS[dateOf(day).getDay()]+' '+fmt(day); }
const TABS = {};
TABS.home = () => {
  const t=today(), st=status(), type=dayType(t), d=dateOf(t), est=estimates().at(-1);
  const pos=v=>Math.max(0,Math.min(100,(v-10)/980*100));
  let h = `<div class="top"><div><div class="small">${DAYS[d.getDay()]} ${fmt(t)}</div><h1>Salut Lenny</h1></div>
    <span class="status ${st.ok?'ok':'late'}">${st.ok?I.check:''}${st.txt}</span></div>
  <div class="hero"><div class="row" style="align-items:flex-end"><div class="grow"><div class="lbl">Score estimé cette semaine</div><div class="big num">${est.T}</div></div>
    <div class="lbl" style="text-align:right">encore <b style="color:var(--hero-ink)">${Math.max(0,GOAL-est.T)}</b> points<br>pour 785</div></div>
    <div class="track"><div class="rail"></div><div class="fill" style="width:${pos(est.T)}%"></div>
      <div class="mk" style="left:${pos(600)}%">départ 600<i></i></div>
      <div class="mk goal" style="left:${pos(GOAL)}%">785<i></i></div>
      <div class="mk now" style="left:${pos(est.T)}%"><i></i></div></div>
    <div class="meta"><span>Listening <b class="num">${est.L}</b></span><span>Reading <b class="num">${est.R}</b></span><button class="link" style="color:var(--hero-mut);min-height:24px;font-size:13px" onclick="go('prog')">Détail</button></div></div>`;
  // semaine
  const monday = t - ((d.getDay()+6)%7);
  h += `<div class="week">` + [0,1,2,3,4,5,6].map(i=>{ const dd=monday+i, ty=dayType(dd);
    let cls = dd<S.start ? '' : S.done[dd] ? 'done' : dd<t ? 'miss' : dd===t ? 'today' : '';
    const lab = dd<S.start ? '·' : S.done[dd] ? '✓' : ty==='gram'?'G':ty==='voc'?'V':'R';
    return `<div class="day"><span>${DAYS1[dateOf(dd).getDay()]}</span><span class="d ${cls}">${lab}</span></div>`; }).join('') + `</div>`;
  // séance du jour
  if(S.done[t]) h += `<div class="okbox"><b>Séance du jour faite.</b> Demain : ${TYPE_TXT[dayType(t+1)].toLowerCase()}.</div>`;
  else { const s=sessionInfo(type, t); if(s) h += `<div class="tile ${s.c}"><div class="row"><div class="badge ${s.c}">${s.icon}</div><div class="grow"><div class="kicker">Aujourd'hui · ${s.kick}</div></div></div>
      <div><div class="title">${esc(s.title)}</div><div class="sub" style="margin-top:4px">${esc(s.sub)}</div></div>
      <button class="${s.c}" onclick="${s.act}">Commencer ${I.arrow}</button></div>`; }
  const miss=missedDays().reverse();
  if(miss.length){ h += `<h2>À rattraper</h2><div class="list">` + miss.slice(0,4).map(dd=>{ const s=sessionInfo(dayType(dd), dd); if(!s) return '';
      return `<button class="item" onclick="${s.act}"><div class="badge ${s.c}" style="width:38px;height:38px;border-radius:12px">${s.icon}</div><div class="grow"><div class="t">${whenTxt(dd)} · ${esc(s.kick)}</div><div class="small">${esc(s.title)}</div></div>${I.arrow}</button>`; }).join('') + `</div>`;
    if(miss.length>4) h += `<div class="small">Et ${miss.length-4} jour(s) plus ancien(s).</div>`; }
  h += `<h2>En plus, si tu as 5 minutes</h2><div class="list"><button class="item" onclick="go('ecoute')"><div class="badge l" style="width:38px;height:38px;border-radius:12px">${I.ear}</div><div class="grow"><div class="t">Écoute · 10 questions</div><div class="small">Entraînement façon Part 2</div></div>${I.arrow}</button></div>`;
  return h;
};

/* ---------- onglet Grammaire ---------- */
TABS.gram = () => {
  const nxt=nextLesson(), ok=L.filter(l=>S.les[l.id]&&S.les[l.id].ok).length;
  let h=`<h1>Grammaire</h1><div class="sub">${ok} leçon${ok>1?'s':''} validée${ok>1?'s':''} sur ${L.length}. Une leçon est validée à 70 %.</div><div class="bar"><div style="width:${pct(ok,L.length)}%"></div></div>`;
  for(const c of [...new Set(L.map(l=>l.chap))]){
    const ls=L.filter(l=>l.chap===c), okc=ls.filter(l=>S.les[l.id]&&S.les[l.id].ok).length;
    h += `<div class="row" style="margin-top:8px"><h2 class="grow" style="margin:0">${esc(c.replace(/^\d+ · /,''))}</h2><span class="small num">${okc} / ${ls.length}</span></div><div class="list">`;
    for(const l of ls){
      const st=S.les[l.id], isNow = nxt && l.id===nxt.id, locked = !st && !isNow && nxt && l.id>nxt.id;
      let dot, sub;
      if(st && st.ok){ dot=`<span class="dot ok">${I.check}</span>`; sub=`<span class="small" style="color:var(--ok)">Validée · meilleur ${st.best}/${st.bn}</span>`; }
      else if(isNow){ dot=`<span class="dot now">${l.id}</span>`; sub=`<span class="small" style="color:var(--g);font-weight:700">${st&&st.att.length?'À refaire · dernier '+st.att.at(-1).s+'/'+st.att.at(-1).n:'Prochaine leçon'}</span>`; }
      else if(st){ dot=`<span class="dot ko">${l.id}</span>`; sub=`<span class="small" style="color:var(--v)">À refaire · dernier ${st.att.at(-1).s}/${st.att.at(-1).n}</span>`; }
      else { dot=`<span class="dot lock">${I.lock}</span>`; sub=`<span class="small">Se débloque après la leçon ${l.id-1}</span>`; }
      h += `<button class="item" ${locked?'disabled':''} onclick="open('lesson',{id:${l.id}})">${dot}<span class="grow"><span class="t" style="display:block">${l.id}. ${esc(l.title)}</span>${sub}</span></button>`;
    }
    h += `</div>`;
  }
  return h;
};

/* ---------- leçon + quiz ---------- */
const SUBS = {};
SUBS.lesson = () => {
  const l=L.find(x=>x.id===CTX.id), st=S.les[l.id];
  let info='';
  if(st && st.att.length){ const a=st.att.at(-1);
    info = `<div class="${st.ok?'okbox':'warn'}" style="font-size:14px"><b>${st.ok?'Leçon validée':'Pas encore validée'}</b><br>Dernier essai : ${a.s}/${a.n} (${pct(a.s,a.n)} %) le ${fmt(a.d)} · meilleur : ${st.best}/${st.bn} · ${st.att.length} essai${st.att.length>1?'s':''}</div>`; }
  const n=l.series[0].length;
  setTimeout(addSpeakers, 0);
  return `${back(TAB==='home'?"Aujourd'hui":TAB==='rev'?'Révisions':'Grammaire')}
    <div class="small" style="color:var(--g);font-weight:700">Leçon ${l.id} · ${esc(l.chap.replace(/^\d+ · /,''))}</div><h1>${esc(l.title)}</h1>${info}
    <div class="lesson" id="lessonbody">${l.html}</div>
    <div class="card"><b>À retenir</b><ul style="margin:0;padding-left:20px">${l.keep.map(k=>`<li>${k}</li>`).join('')}</ul></div>
    <button class="g" onclick="startLessonQuiz(${l.id},${CTX.day==null?'null':CTX.day})">Quiz · ${n} questions ${I.arrow}</button>
    <div class="small center">${need(n)}/${n} (70 %) pour valider la leçon</div>`;
};
function addSpeakers(){
  document.querySelectorAll('#lessonbody .ex').forEach(ex=>{
    const txt=plain(ex.innerHTML);
    if(!looksEnglish(txt)){ ex.classList.add('fr'); return; }
    SAYQ.push(txt); const b=document.createElement('button'); b.className='icon say'; b.setAttribute('aria-label','Écouter l\'exemple'); b.innerHTML=I.spk;
    const i=SAYQ.length-1; b.onclick=()=>sayIdx(i); ex.prepend(b);
  });
}
function startLessonQuiz(id, day){
  const l=L.find(x=>x.id===id), st=S.les[id], k = st ? st.att.length % l.series.length : 0;
  startQuiz({kind:'lesson', id, day, title:`Leçon ${id} · ${l.title}`, qs:l.series[k].map(q=>Object.assign({lesson:id}, q)), serie:k});
}
function startQuiz(ctx){
  ctx.qs = ctx.qs.map(q=>Object.assign({}, q, {order:shuffle(q.o.map((_,i)=>i))}));
  ctx.i=0; ctx.score=0; ctx.answered=false; ctx.pick=null; ctx.wrong=[];
  open('quiz', ctx);
}
SUBS.quiz = () => {
  const c=CTX, q=c.qs[c.i], n=c.qs.length;
  let h = `<div class="row"><span class="small grow">${esc(c.title)}</span><button class="link" onclick="ask('Arrêter le quiz ? Il ne sera pas compté.',()=>{SUB=null;render()})">Arrêter</button></div>
    <div class="row"><div class="bar grow"><div style="width:${pct(c.i+(c.answered?1:0),n)}%"></div></div><span class="small num">${c.i+1}/${n}</span></div>
    <div class="q">${q.p}</div>`;
  q.order.forEach((oi,pos)=>{
    let cls=''; if(c.answered){ if(oi===0) cls='right'; else if(oi===c.pick) cls='wrong'; }
    h += `<button class="opt ${cls}" ${c.answered?'disabled':''} onclick="answer(${oi})"><span class="k">${'ABCD'[pos]}</span><span class="lab">${esc(q.o[oi])}</span>${cls==='right'?I.check:''}</button>`;
  });
  if(c.answered){
    const full = q.p.includes('___') ? q.p.replace('___', q.o[0]) : '';
    h += `<div class="feedback ${c.pick===0?'ok':'ko'}"><div class="row"><b class="h grow">${c.pick===0?'Correct':'Réponse : '+esc(q.o[0])}</b>${full && looksEnglish(full) ? sayBtn(plain(full)) : ''}</div><div>${q.e}</div></div>
      <button class="g" onclick="nextQ()">${c.i+1<n?'Question suivante':'Voir mon score'} ${I.arrow}</button>`;
  }
  return h;
};
function answer(oi){
  const c=CTX; if(c.answered) return; c.answered=true; c.pick=oi;
  const q=c.qs[c.i];
  if(oi===0) c.score++; else { c.wrong.push(q); logErr({kind:'g', lesson:q.lesson, p:q.p, ans:q.o[oi], good:q.o[0]}); save(); }
  render();
}
function nextQ(){ const c=CTX; if(c.i+1<c.qs.length){ c.i++; c.answered=false; c.pick=null; render(); window.scrollTo(0,0); } else finishQuiz(); }
function finishQuiz(){
  const c=CTX, n=c.qs.length, s=c.score, ok = s>=need(n);
  logRes('g', s, n);
  if(c.kind==='lesson'){
    const st = S.les[c.id] || {att:[], best:0, bn:n, ok:false};
    st.att.push({d:today(), s, n, serie:c.serie});
    if(pct(s,n) >= pct(st.best, st.bn)) { st.best=s; st.bn=n; }
    if(ok) st.ok=true;
    S.les[c.id]=st;
    markDone(c.day!=null ? c.day : (dayType(today())==='gram' && !S.done[today()] ? today() : null), 'gram');
  } else if(c.kind==='general'){ markDone(c.day, 'gram'); }
  else if(c.kind==='recap'){ S.recaps.push({d:today(), s, n}); markDone(c.day, 'recap'); }
  save();
  open('result', {kind:c.kind, id:c.id, s, n, ok, wrong:c.wrong, title:c.title, color:'g'});
}
function ring(s, n, color){
  const r=64, C=2*Math.PI*r, p=n? s/n : 0;
  return `<div class="ring"><svg width="150" height="150" viewBox="0 0 150 150" aria-hidden="true"><circle cx="75" cy="75" r="${r}" fill="none" stroke="var(--soft)" stroke-width="12"/>
    <circle cx="75" cy="75" r="${r}" fill="none" stroke="var(--${color})" stroke-width="12" stroke-linecap="round" stroke-dasharray="${C*p} ${C}"/></svg>
    <div class="in"><b class="num">${s}/${n}</b><span class="small">${pct(s,n)} %</span></div></div>`;
}
SUBS.result = () => {
  const c=CTX, l = c.kind==='lesson' ? L.find(x=>x.id===c.id) : null;
  let msg;
  if(c.kind==='lesson') msg = c.ok ? 'Leçon validée. La suivante sera ta prochaine leçon de grammaire.' : `Pas encore validée : il faut ${need(c.n)}/${c.n}. Relis la leçon, puis refais le quiz : tu auras d'autres questions.`;
  else if(c.kind==='listen') msg = c.ok ? 'Bien joué. Ton oreille progresse.' : 'Réécoute les phrases ratées ci-dessous, en vitesse lente si besoin.';
  else msg = c.ok ? 'Bien joué.' : 'Relis les règles des questions ratées ci-dessous.';
  let h = `<div class="small center">${esc(c.title)}</div>${ring(c.s,c.n,c.ok?'ok':c.color)}<div class="center" style="font-weight:600">${msg}</div>`;
  if(c.wrong.length && c.kind!=='listen') h += `<h2>Tes erreurs</h2>` + c.wrong.map(q=>`<div class="card" style="gap:4px"><div>${q.p}</div><div style="color:var(--ok);font-weight:700">${esc(q.o[0])}</div><div class="small">${q.e}</div></div>`).join('');
  if(c.wrong.length && c.kind==='listen') h += `<h2>Tes erreurs</h2>` + c.wrong.map(q=>`<div class="card"><div class="row"><div class="grow"><b>${esc(q.q)}</b><div style="color:var(--ok);font-weight:700">${esc(q.o[0])}</div></div>${sayBtn(q.q+' ... '+q.o[0])}</div><div class="small">${q.e}</div></div>`).join('');
  if(l && !c.ok) h += `<button class="g" onclick="open('lesson',{id:${l.id}})">Relire la leçon</button><button class="sec" onclick="startLessonQuiz(${l.id},null)">Refaire le quiz</button>`;
  h += `<button class="${l&&!c.ok?'link':''}" onclick="go('home')">Retour à l'accueil</button>`;
  return h;
};

/* ---------- révisions ---------- */
function weightedPool(ids){
  const errCount={}; S.errs.forEach(e=>{ if(e.kind==='g') errCount[e.lesson]=(errCount[e.lesson]||0)+1; });
  const pool=[];
  for(const l of L.filter(l=>ids.includes(l.id))){ const w=1+(errCount[l.id]||0); for(const s of l.series) for(const q of s) pool.push({q:Object.assign({lesson:l.id},q), w:w*Math.random()}); }
  return pool.sort((a,b)=>b.w-a.w).map(x=>x.q);
}
function startGeneral(day){ startQuiz({kind:'general', day, title:'Révision générale', qs:weightedPool(L.map(l=>l.id)).slice(0,16)}); }
function startErrors(){
  const seen=new Set(), qs=[];
  for(const e of S.errs.slice().reverse()){ if(e.kind!=='g') continue; const l=L.find(x=>x.id===e.lesson); if(!l) continue;
    for(const s of l.series) for(const q of s) if(q.p===e.p && !seen.has(q.p)){ seen.add(q.p); qs.push(Object.assign({lesson:l.id},q)); } }
  if(!qs.length){ note("Aucune erreur de grammaire enregistrée pour l'instant."); return; }
  startQuiz({kind:'errors', title:'Mes erreurs de grammaire', qs:qs.slice(0,10)});
}
function doneIds(){ return L.filter(l=>S.les[l.id]&&S.les[l.id].att.length).map(l=>l.id); }
SUBS.recapintro = () => {
  const ids=doneIds();
  if(!ids.length) return `${back("Retour")}<h1>Récap du dimanche</h1><div class="warn">Tu n'as encore fait aucune leçon. Le récap reprendra tes leçons dès que tu en auras fait.</div>
    <button onclick="markDone(${CTX.day},'recap');go('home')">Marquer ce récap comme fait</button>`;
  const ls=L.filter(l=>ids.includes(l.id));
  return `${back("Retour")}<h1>Récap du dimanche</h1>
    <div class="sub">30 à 40 minutes. Relis chaque règle et invente une phrase d'exemple à voix haute (10 min). Revois tes mots ratés dans l'onglet Vocab (5 min). Puis fais le quiz de 15 questions (20 min).</div>
    ${ls.map(l=>`<div class="card" style="gap:6px"><b>${l.id}. ${esc(l.title)}</b><ul style="margin:0;padding-left:20px;font-size:15px">${l.keep.map(k=>`<li>${k}</li>`).join('')}</ul></div>`).join('')}
    <button class="g" onclick="startQuiz({kind:'recap',day:${CTX.day},title:'Récap du dimanche',qs:weightedPool(doneIds()).slice(0,15)})">Quiz récap · 15 questions ${I.arrow}</button>`;
};
TABS.rev = () => {
  const t=today(); let h=`<h1>Révisions</h1>`;
  h += `<div class="tile l"><div class="kicker">Chaque dimanche</div><div class="title">Récap de la semaine</div>
    <div class="sub">${S.recaps.length?'Dernier récap : '+S.recaps.at(-1).s+'/'+S.recaps.at(-1).n+' le '+fmt(S.recaps.at(-1).d):'Les règles vues et 15 questions qui mélangent tout, en 30 à 40 minutes.'}</div>
    <button class="l" onclick="open('recapintro',{day:${dayType(t)==='recap'&&!S.done[t]?t:'null'}})">Faire un récap</button></div>`;
  const done=L.filter(l=>S.les[l.id]&&S.les[l.id].att.length);
  h += `<h2>Mes leçons</h2>`;
  if(!done.length) h += `<div class="card small">Les leçons que tu fais apparaîtront ici, avec ton meilleur et ton dernier score.</div>`;
  else h += `<div class="list">` + done.map(l=>{ const st=S.les[l.id], a=st.att.at(-1);
    return `<button class="item" onclick="open('lesson',{id:${l.id}})"><div class="grow"><div class="t">${l.id}. ${esc(l.title)}</div><div class="small">Meilleur ${st.best}/${st.bn} · dernier ${a.s}/${a.n} le ${fmt(a.d)}</div></div>
      <span class="pill ${st.ok?'ok':'late'}">${st.ok?'Validée':'À refaire'}</span></button>`; }).join('') + `</div>`;
  const ec={}; S.errs.forEach(e=>{ if(e.kind==='g') ec[e.lesson]=(ec[e.lesson]||0)+1; });
  const weak=Object.entries(ec).sort((a,b)=>b[1]-a[1]).slice(0,4), vweak=allWords().filter(w=>vp(w.k)&&vp(w.k).b===0).slice(0,5);
  h += `<h2>Mes points faibles</h2><div class="card">`;
  if(!weak.length && !vweak.length) h += `<div class="small">Rien pour l'instant : ils se calculent à partir de tes erreurs.</div>`;
  h += weak.map(([id,n])=>{ const l=L.find(x=>x.id==id); return l?`<div class="row"><span class="grow">${esc(l.title)}</span><span class="small" style="color:var(--ko);font-weight:700">${n} erreur${n>1?'s':''}</span></div>`:''; }).join('');
  if(vweak.length) h += `<div class="small">Mots ratés : ${vweak.map(w=>esc(head(w.en))).join(', ')}</div>`;
  h += `<div class="btnrow"><button class="sec" onclick="startErrors()">Grammaire</button><button class="sec" onclick="startVocab('errors',null)">Mots ratés</button></div></div>`;
  const all=allValidated();
  h += `<h2>Révision générale</h2><div class="card">${all?`<div>16 questions qui mêlent toutes les leçons, tes points faibles en premier. Chaque jour de grammaire en propose une.</div><button class="g" onclick="startGeneral(null)">Lancer une révision générale</button>`
    :`<div class="row">${I.lock}<span class="grow">Se débloque quand les ${L.length} leçons sont validées.</span></div><div class="bar"><div style="width:${pct(L.filter(l=>S.les[l.id]&&S.les[l.id].ok).length,L.length)}%;background:var(--mut)"></div></div>`}</div>`;
  return h;
};

/* ---------- vocabulaire ---------- */
TABS.voc = () => {
  const c=vocabCounts(), p=pickVocab('daily');
  return `<h1>Vocabulaire</h1>
   <div class="stats3"><div class="stat"><b style="color:var(--ok)" class="num">${c.master}</b><span class="small">acquis</span></div><div class="stat"><b style="color:var(--v)" class="num">${c.wrong}</b><span class="small">ratés</span></div><div class="stat"><b class="num">${c.fresh}</b><span class="small">jamais vus</span></div></div>
   <div class="tile v"><div class="kicker">Séance de ${p.list.length} mots</div>
     <div class="mix">${['var(--v)','var(--ko)','var(--ok)'].map((col,i)=>{ const n=[p.nNew,p.nWrong,p.list.length-p.nNew-p.nWrong][i]; return `<div style="width:${pct(n,p.list.length)}%;background:${col}"></div>`; }).join('')}</div>
     <div class="row small" style="justify-content:space-between"><span>${p.nNew} nouveaux</span><span>${p.nWrong} ratés</span><span>${p.list.length-p.nNew-p.nWrong} anciens à revoir</span></div>
     <div class="seg" role="group" aria-label="Mode"><button class="${S.set.audio?'':'on'}" onclick="S.set.audio=false;save();render()">Je lis le mot</button><button class="${S.set.audio?'on':''}" onclick="S.set.audio=true;save();render()">J'écoute le mot</button></div>
     <button class="v" onclick="startVocab('daily',${dayType(today())==='voc'&&!S.done[today()]?today():'null'})">Commencer ${I.arrow}</button></div>
   <div class="small">Tu lis ou tu entends le mot anglais, et tu écris sa traduction en français, comme au TOEIC. Un mot juste revient de plus en plus tard (1, 2, 4, 7 puis 14 jours). Au bout de 5 bonnes réponses d'affilée, il est acquis.</div>
   <div class="btnrow"><button class="sec" onclick="startVocab('errors',null)">Mots ratés</button><button class="sec" onclick="open('addword')">Ajouter un mot</button></div>
   <button class="link" onclick="open('allwords')">Voir les ${c.total} mots et mon niveau</button>`;
};
function startVocab(mode, day){
  const p=pickVocab(mode), list = mode==='errors' ? p : p.list;
  if(!list.length){ note(mode==='errors'?'Aucun mot raté pour l\'instant.':'Aucun mot disponible.'); return; }
  open('vsession', {mode, day, audio:S.set.audio, queue:shuffle(list).map(w=>({w, retry:false})), pos:0, right:0, total:list.length, missed:[], answered:false});
  if(S.set.audio) TTS.say(head(CTX.queue[0].w.en));
}
SUBS.vsession = () => {
  const c=CTX, it=c.queue[c.pos], w=it.w, p=vp(w.k), hd=head(w.en), hidden = c.audio && !c.answered;
  return `<div class="row"><span class="small grow">${it.retry?'2e chance · mot raté plus tôt':'Mot '+(c.pos+1)+' sur '+c.total}</span>
     <button class="link" onclick="ask('Arrêter ? Les réponses déjà données sont gardées.',()=>{SUB=null;render()})">Arrêter</button></div>
   <div class="bar v"><div style="width:${pct(c.pos,c.queue.length)}%"></div></div>
   <div class="card" style="gap:12px;padding:20px"><div class="small">${p? 'Niveau '+p.b+'/'+MASTER+' · '+p.ok+' juste'+(p.ok>1?'s':'')+', '+p.ko+' erreur'+(p.ko>1?'s':'') : 'Nouveau mot'}</div>
     <div class="row"><div class="word grow">${hidden?'<span style="color:var(--mut)">Écoute…</span>':esc(hd)}</div>${sayBtn(hd)}</div>
     ${!hidden && w.en!==hd?`<div class="small">${esc(w.en)}</div>`:''}
     <label for="vans" class="small" style="font-weight:600">Ta traduction en français</label>
     <input id="vans" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" class="${c.answered?(c.ok?'ok':'ko'):''}" value="${esc(c.ans||'')}" ${c.answered?'disabled':''}
       onkeydown="if(event.key==='Enter'){event.preventDefault();vsubmit()}">
     ${c.answered?`<div class="feedback ${c.ok?'ok':'ko'}" style="padding:12px 14px"><b class="h">${c.ok?'Correct':'Pas tout à fait'}</b><div><b>${esc(w.en)}</b> = ${esc(w.fr)}</div>
       ${!c.ok?`<button class="link" style="justify-content:flex-start" onclick="voverride()">En fait, j'avais bon</button>`:''}</div>`:''}
   </div>
   <button class="v" onclick="vsubmit()">${c.answered?'Mot suivant':'Valider'} ${I.arrow}</button>
   <div class="small">Les accents et les petites fautes de frappe sont acceptés.</div>`;
};
function vsubmit(){
  const c=CTX;
  if(c.answered){ c.pos++; c.answered=false; c.ans=''; if(c.pos>=c.queue.length) return vfinish(); render(); if(c.audio) TTS.say(head(c.queue[c.pos].w.en)); return; }
  const val=document.getElementById('vans').value; if(!val.trim()) return;
  const it=c.queue[c.pos]; c.ans=val; c.answered=true; c.ok=isRight(val, it.w.fr);
  if(!it.retry){ recordWord(it.w, c.ok); if(c.ok) c.right++; else { c.missed.push(it.w); c.queue.push({w:it.w, retry:true}); } }
  it.ok=c.ok; render();
}
function voverride(){
  const c=CTX, it=c.queue[c.pos]; if(it.ok) return;
  if(!it.retry){ const p=vp(it.w.k); p.ko--; p.ok++; p.b=1; p.due=today()+INTERVALS[1]; S.errs.pop(); save(); c.right++;
    c.missed=c.missed.filter(w=>w!==it.w); c.queue.pop(); }
  it.ok=true; c.ok=true; render();
}
function vfinish(){
  const c=CTX; S.vhist.push({d:today(), s:c.right, n:c.total}); logRes('v', c.right, c.total);
  if(c.mode==='daily') markDone(c.day!=null ? c.day : null, 'voc');
  save(); open('vresult', c);
}
SUBS.vresult = () => {
  const c=CTX;
  return `<div class="small center">Vocabulaire</div>${ring(c.right,c.total,'v')}
   ${c.missed.length?`<h2>Ces mots reviendront en priorité</h2><div class="list">${c.missed.map(w=>`<div class="item"><div class="grow"><div class="t">${esc(w.en)}</div><div class="small">${esc(w.fr)}</div></div>${sayBtn(head(w.en))}</div>`).join('')}</div>`:'<div class="center">Aucune erreur, bravo.</div>'}
   <button onclick="go('home')">Retour à l'accueil</button>`;
};
SUBS.addword = () => {
  const c=CTX, k=c.en?vkey(c.en):'', ex = k ? allWords().find(w=>w.k===k) : null;
  return `${back('Vocabulaire')}<h1>Ajouter un mot</h1>
   <div class="card"><label for="aen" class="small" style="font-weight:600">Le mot en anglais</label>
   <input id="aen" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" value="${esc(c.en||'')}" oninput="CTX.en=this.value;checkDup()">
   <label for="afr" class="small" style="font-weight:600">La traduction en français</label>
   <input id="afr" type="text" autocomplete="off" autocorrect="off" value="${esc(c.fr||'')}" oninput="CTX.fr=this.value"></div>
   <div id="dup">${dupHtml(ex)}</div>
   <button class="v" onclick="addWord()">Ajouter le mot</button>
   <div class="small center">Les mots ajoutés passent en priorité parmi les mots nouveaux.</div>
   ${S.custom.length?`<h2>Mes mots ajoutés (${S.custom.length})</h2><div class="list">${S.custom.slice().reverse().map(w=>`<div class="item"><div class="grow"><div class="t">${esc(w.en)}</div><div class="small">${esc(w.fr)}</div></div></div>`).join('')}</div>`:''}`;
};
function dupHtml(ex){
  if(!ex) return '';
  const p=vp(ex.k);
  return `<div class="warn"><b style="color:var(--v)">Ce mot est déjà dans ta liste</b><span>${esc(ex.en)} = ${esc(ex.fr)}</span>
    <span class="small">${p?'Niveau '+p.b+'/'+MASTER+' · '+p.ok+' juste(s), '+p.ko+' erreur(s)':'Pas encore vu'}${ex.src==='toeic'?' · liste TOEIC':ex.src==='perso'?' · ta liste':' · ajouté par toi'}</span></div>`;
}
function checkDup(){ const k=vkey(CTX.en||''); document.getElementById('dup').innerHTML = dupHtml(k?allWords().find(w=>w.k===k):null); }
function addWord(){
  const en=(CTX.en||'').trim(), fr=(CTX.fr||'').trim();
  if(!en||!fr){ note('Écris le mot anglais et sa traduction.'); return; }
  const k=vkey(en), ex=allWords().find(w=>w.k===k);
  const done=()=>{ _W=null; save(); CTX={}; render(); note('Mot ajouté.'); };
  if(ex){ ask(`« ${head(ex.en)} » est déjà dans ta liste (${ex.fr}). Remplacer sa traduction par « ${fr} » ?`, ()=>{
    const i=S.custom.findIndex(w=>vkey(w.en)===k); if(i>=0) S.custom[i].fr=fr; else S.custom.push({en, fr, src:'ajout'}); done(); }); return; }
  S.custom.push({en, fr, src:'ajout'}); done();
}
SUBS.allwords = () => {
  const W=allWords(); let theme=null, h=`${back('Vocabulaire')}<h1>${W.length} mots</h1>`;
  const groups={}; W.forEach(w=>{ const g=w.src==='toeic'?w.theme:w.src==='perso'?'Ta liste':'Tes ajouts'; (groups[g]=groups[g]||[]).push(w); });
  for(const [g,ws] of Object.entries(groups)){
    h += `<h2>${esc(g)}</h2><div class="list">` + ws.map(w=>{ const p=vp(w.k); return `<div class="item"><div class="grow"><div class="t">${esc(w.en)}</div><div class="small">${esc(w.fr)}</div></div>
      <span class="small" style="white-space:nowrap">${p?(p.b>=MASTER?'acquis':(p.b===0?'raté':'niv. '+p.b)):''}</span>${sayBtn(head(w.en))}</div>`; }).join('') + `</div>`;
  }
  return h;
};

/* ---------- écoute ---------- */
TABS.ecoute = () => {
  const doneN = LST.filter((_,i)=>S.lis[i]).length;
  let h = `<h1>Écoute</h1><div class="sub">Comme en Part 2 : tu entends une question, puis trois réponses (A, B et C). Rien n'est écrit : choisis la réponse logique.</div>`;
  if(!TTS.ok) h += `<div class="warn">La voix n'est pas disponible sur cet appareil.</div>`;
  h += `<div class="card"><b>Vitesse de la voix</b><div class="seg"><button class="${S.set.rate!=='slow'?'on':''}" onclick="S.set.rate='normal';save();render()">Normale</button><button class="${S.set.rate==='slow'?'on':''}" onclick="S.set.rate='slow';save();render()">Lente</button></div>
    <div class="small">Commence en lent si tu veux, puis passe en normal : au TOEIC, la vitesse est normale.</div></div>`;
  h += `<h2>Séries</h2><div class="list">` + LST.map((s,i)=>{ const r=S.lis[i];
    return `<button class="item" onclick="startListen(${i})"><span class="dot ${r?(r.best>=7?'ok':'ko'):'lock'}" style="${r?'':'color:var(--l);background:var(--l2)'}">${r&&r.best>=7?I.check:i+1}</span>
      <div class="grow"><div class="t">Série ${i+1} · ${s.length} questions</div><div class="small">${r?'Meilleur '+r.best+'/'+s.length+' · dernier '+r.last+'/'+s.length:'Pas encore faite'}</div></div>${I.arrow}</button>`; }).join('') + `</div>`;
  h += `<div class="small">${doneN} série${doneN>1?'s':''} faite${doneN>1?'s':''} sur ${LST.length}. Une série est réussie à 7/10.</div>`;
  return h;
};
function startListen(i){
  const qs=LST[i].map(q=>Object.assign({}, q, {order:shuffle([0,1,2])}));
  open('lsession', {serie:i, qs, i:0, score:0, answered:false, pick:null, wrong:[], played:false});
}
function playItem(){
  const c=CTX, q=c.qs[c.i]; c.played=true; c.playing=true; render();
  TTS.seq([{t:q.q, v:0}].concat(q.order.map((oi,p)=>({t:'ABC'[p]+'. '+q.o[oi], v:1}))), ()=>{ if(SUB==='lsession'){ c.playing=false; render(); } });
}
SUBS.lsession = () => {
  const c=CTX, q=c.qs[c.i], n=c.qs.length;
  let h = `<div class="row"><span class="small grow">Écoute · série ${c.serie+1}</span><button class="link" onclick="ask('Arrêter ? Cette série ne sera pas comptée.',()=>{speechSynthesis.cancel();SUB=null;render()})">Arrêter</button></div>
    <div class="row"><div class="bar l grow"><div style="width:${pct(c.i+(c.answered?1:0),n)}%"></div></div><span class="small num">${c.i+1}/${n}</span></div>
    <div class="card center" style="padding:22px;gap:8px"><button class="play" aria-label="Écouter la question et les réponses" onclick="playItem()">${I.play}</button>
      <div class="small">${c.playing?'Écoute en cours…':c.played?'Touche pour réécouter':'Touche pour écouter la question et les 3 réponses'}</div></div>
    <div class="abc">${[0,1,2].map(p=>{ const oi=q.order[p]; let cls=''; if(c.answered){ if(oi===0) cls='right'; else if(oi===c.pick) cls='wrong'; }
      return `<button class="${cls}" ${c.answered||!c.played?'disabled':''} onclick="lanswer(${oi})" aria-label="Réponse ${'ABC'[p]}">${'ABC'[p]}</button>`; }).join('')}</div>`;
  if(!c.played) h += `<div class="small center">Les boutons s'activent après la première écoute.</div>`;
  if(c.answered){
    h += `<div class="feedback ${c.pick===0?'ok':'ko'}"><b class="h">${c.pick===0?'Correct':'Pas tout à fait'}</b>
      <div class="script"><div><b>${esc(q.q)}</b></div>${q.order.map((oi,p)=>`<div class="${oi===0?'r':''}">${'ABC'[p]}. ${esc(q.o[oi])}</div>`).join('')}</div><div>${q.e}</div></div>
      <button class="l" onclick="lnext()">${c.i+1<n?'Question suivante':'Voir mon score'} ${I.arrow}</button>`;
  }
  return h;
};
function lanswer(oi){ const c=CTX; if(c.answered) return; speechSynthesis.cancel(); c.playing=false; c.answered=true; c.pick=oi; if(oi===0) c.score++; else c.wrong.push(c.qs[c.i]); render(); }
function lnext(){
  const c=CTX;
  if(c.i+1<c.qs.length){ c.i++; c.answered=false; c.pick=null; c.played=false; render(); window.scrollTo(0,0); return; }
  const r=S.lis[c.serie]||{best:0,last:0,n:0}; r.last=c.score; r.best=Math.max(r.best,c.score); r.n++; S.lis[c.serie]=r;
  logRes('l', c.score, c.qs.length); save();
  open('result', {kind:'listen', s:c.score, n:c.qs.length, ok:c.score>=7, wrong:c.wrong, title:`Écoute · série ${c.serie+1}`, color:'l'});
}

/* ---------- progrès ---------- */
TABS.prog = () => {
  const st=status(), c=vocabCounts(), ok=L.filter(l=>S.les[l.id]&&S.les[l.id].ok).length, est=estimates(), cur=est.at(-1);
  const rows = est.slice().reverse().slice(0,8).map(e=>`<div class="item" style="min-height:48px"><div class="grow"><div class="t">Semaine du ${fmt(weekStart(e.w))}</div><div class="small">${e.test?'Test blanc saisi':e.data?'Estimé d\'après tes quiz':'Pas assez de quiz : on garde l\'estimation précédente'}</div></div>
     <span class="small num">L ${e.L} · R ${e.R}</span><b class="num" style="min-width:42px;text-align:right">${e.T}</b></div>`).join('');
  return `<h1>Progrès</h1>
   <div class="card"><div class="row"><div class="grow"><b>Score estimé</b><div class="small">Listening ${cur.L} · Reading ${cur.R}</div></div><b class="num" style="font-family:var(--display);font-size:34px">${cur.T}</b></div>
     <div class="chart">${chartSVG(est)}</div>
     <div class="small">Estimation indicative, calculée chaque semaine à partir de tes quiz : grammaire et vocabulaire pour le Reading, écoute pour le Listening. Elle bouge de 40 points au maximum par semaine. Seul un test blanc donne un vrai score : quand tu en saisis un, l'estimation se recale dessus.</div></div>
   <div class="list">${rows}</div>
   <div class="stats3"><div class="stat"><b class="num" style="color:var(--g)">${ok}</b><span class="small">leçons sur ${L.length}</span></div><div class="stat"><b class="num" style="color:var(--ok)">${c.master}</b><span class="small">mots acquis</span></div><div class="stat"><b style="font-size:17px;padding:5px 0;color:${st.ok?'var(--ok)':'var(--v)'}">${st.ok?'À jour':'Retard'}</b><span class="small">${st.ok?'statut':st.txt.replace('En retard de ','')}</span></div></div>
   <h2>Tests blancs</h2><div class="card"><div class="small">Après un test blanc complet, saisis ton score : l'estimation se recale dessus.</div>
     ${S.tests.slice().sort((a,b)=>b.d-a.d).map(x=>`<div class="row"><span class="grow">${fmt(x.d)} · L ${x.l} / R ${x.r}</span><b class="num">${x.l+x.r}</b></div>`).join('')}
     <div class="btnrow"><input id="tl" type="number" inputmode="numeric" placeholder="Listening" aria-label="Score Listening"><input id="tr" type="number" inputmode="numeric" placeholder="Reading" aria-label="Score Reading"></div>
     <button class="sec" onclick="addTest()">Ajouter ce score</button></div>
   <h2>Carnet d'erreurs</h2><button class="sec" onclick="open('errs')">Voir mes ${S.errs.length} erreur${S.errs.length>1?'s':''}</button>
   <h2>Sauvegarde</h2><div class="card"><div class="small">Tout est enregistré sur ce téléphone. Exporte une copie de temps en temps : le fichier va dans l'app Fichiers.</div>
     <button class="sec" onclick="exportData()">Exporter ma progression</button>
     <label class="btn sec" style="background:var(--card);color:var(--ink);border:1px solid var(--line)">Restaurer une sauvegarde<input type="file" accept=".json,application/json" onchange="importData(event)" style="display:none"></label>
     <button class="link" onclick="resetAll()">Tout remettre à zéro</button></div>
   <div class="tiny center">Commencé le ${fmt(S.start)} · ${L.length} leçons · ${VOC.length} mots · ${LST.length*10} questions d'écoute</div>`;
};
function addTest(){
  const l=+document.getElementById('tl').value, r=+document.getElementById('tr').value;
  if(!(l>=5&&l<=495&&r>=5&&r<=495)){ note('Entre deux scores entre 5 et 495.'); return; }
  S.tests.push({d:today(), l, r}); save(); render();
}
SUBS.errs = () => {
  const e=S.errs.slice().reverse();
  return `${back('Progrès')}<h1>Carnet d'erreurs</h1>
   ${e.length?`<div class="list">${e.slice(0,200).map(x=> x.kind==='g'
     ? `<div class="item"><div class="grow"><div style="font-size:15px">${x.p}</div><div class="small">Ta réponse : <s>${esc(x.ans)}</s> · bonne réponse : <b style="color:var(--ok)">${esc(x.good)}</b> · ${fmt(x.d)}</div></div></div>`
     : `<div class="item"><div class="grow"><b>${esc(x.en)}</b> = ${esc(x.fr)}<div class="small">Vocabulaire · ${fmt(x.d)}</div></div></div>`).join('')}</div>`:'<div class="card small">Aucune erreur pour l\'instant.</div>'}`;
};
function exportData(){
  const blob=new Blob([JSON.stringify(S)],{type:'application/json'}), a=document.createElement('a');
  a.href=URL.createObjectURL(blob); a.download='toeic785-sauvegarde-'+new Date().toISOString().slice(0,10)+'.json'; document.body.appendChild(a); a.click(); a.remove();
}
function importData(ev){
  const f=ev.target.files[0]; if(!f) return; const r=new FileReader();
  r.onload=()=>{ let d; try{ d=JSON.parse(r.result); if(d.v!==1||!d.les) throw 0; }catch(_){ note('Fichier non reconnu.'); return; }
    ask('Remplacer ta progression actuelle par cette sauvegarde ?', ()=>{ S=Object.assign(blank(), d); S.set=Object.assign(blank().set, d.set||{}); _W=null; save(); go('home'); note('Progression restaurée.'); }); };
  r.readAsText(f);
}
function resetAll(){ ask('Effacer toute ta progression ?', ()=>ask("Vraiment ? C'est impossible à annuler.", ()=>{ S=blank(); _W=null; save(); go('home'); })); }

/* ---------- fenêtres de message ---------- */
function modal(msg, btns){
  const o=document.createElement('div'); o.className='modal';
  o.innerHTML=`<div class="box" role="dialog" aria-modal="true"><div>${esc(msg)}</div><div class="btnrow"></div></div>`;
  const g=o.querySelector('.btnrow'); if(btns.length===1) g.style.gridTemplateColumns='1fr';
  btns.forEach(b=>{ const e=document.createElement('button'); e.textContent=b.t; if(b.sec) e.className='sec'; e.onclick=()=>{ o.remove(); b.fn&&b.fn(); }; g.appendChild(e); });
  o.addEventListener('click', ev=>{ if(ev.target===o) o.remove(); });
  document.body.appendChild(o); g.lastChild.focus();
}
function note(msg){ modal(msg,[{t:'OK'}]); }
function ask(msg, yes){ modal(msg,[{t:'Annuler',sec:true},{t:'Oui',fn:yes}]); }

/* ---------- démarrage ---------- */
document.querySelectorAll('nav button').forEach(b=>b.addEventListener('click', ()=>go(b.dataset.tab)));
if(!localStorage.getItem(KEY)) save();
render();
if('serviceWorker' in navigator && location.protocol.startsWith('http')){
  navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(r=>r.update()).catch(()=>{});
  let reloaded=false; navigator.serviceWorker.addEventListener('controllerchange', ()=>{ if(!reloaded){ reloaded=true; location.reload(); } });
}
// Si les leçons ou les mots ne se sont pas chargés, proposer une réparation en un geste.
async function repairApp(){
  try{ const regs=await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map(r=>r.unregister())); }catch(e){}
  try{ const k=await caches.keys(); await Promise.all(k.map(x=>caches.delete(x))); }catch(e){}
  location.replace(location.pathname+'?r='+Date.now());
}
if(!L.length || !VOC.length){
  const b=document.createElement('div'); b.className='modal';
  b.innerHTML='<div class="box" role="alertdialog"><b>Les leçons ou les mots ne se sont pas chargés.</b><div>Vérifie que tu as internet, puis touche Réparer : l\'appli se recharge entièrement. Ta progression est gardée.</div><button onclick="repairApp()">Réparer l\'appli</button></div>';
  document.body.appendChild(b);
}
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden && !SUB) render(); });
