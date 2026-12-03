'use strict';
// The request panel for one Library share (LB3.2, CC-20261201-hn2n; execution contract C8, C9, C11, D4). It is drawn in
// trackview.js's one panel, which never takes focus, and every button carries the share's id and its progressKey, so a
// late click from an older page is refused by the extension.
//
// Reading (D4): every required range is a block of its own (data-r). A range counts as shown once every slice of it,
// from its first to its last pixel, has been inside the panel for at least DWELL ms without a break. That is what "fully on
// screen" means for a range taller than the panel. Pressing End, dragging the scrollbar or scrolling fast shows each part
// for less than DWELL ms, so nothing between is counted. A resize, zoom or font change moves the pixels, so the partial
// pixel cover is dropped (finished ranges stay: they are text, not pixels). Hidden panel: nothing counts.
//
// Approve: off until every range was shown (the extension checks again; the server checks the hash). Enter never approves:
// it is swallowed on the Approve button, and a keyboard click while the last key pressed was Enter is ignored. Space or a click asks the extension,
// which confirms in VS Code (Cancel first) with the item and the audience named.
//
// Text goes in with textContent only; the data arrives as JSON in a script tag, with < escaped, never as markup.
const DWELL = 400;

// <, U+2028 and U+2029 are written as JSON escapes, so the data can never end its script tag or a line in it. Built from
// char codes, so this file holds no escape sequences that editors or tools might turn into the characters themselves.
const SCRIPT_UNSAFE = new RegExp('[<' + String.fromCharCode(0x2028, 0x2029) + ']', 'g');
const escape = (c) => String.fromCharCode(92) + 'u' + c.charCodeAt(0).toString(16).padStart(4, '0');
function page(nonce, model) {
  const json = JSON.stringify(model).replace(SCRIPT_UNSAFE, escape);
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width,initial-scale=1"><style nonce="${nonce}">${STYLE}</style></head><body><div id="root"></div>
<script nonce="${nonce}" id="d" type="application/json">${json}</script><script nonce="${nonce}">const DWELL=${DWELL};${JS}</script></body></html>`;
}

const STYLE = `body{font-family:var(--vscode-font-family);font-size:13px;color:var(--vscode-foreground);background:var(--vscode-editor-background);margin:0;padding:12px;max-width:760px;overflow-wrap:anywhere}
*{box-sizing:border-box}h1{font-size:15px;margin:0 0 4px}.by,.sub{margin:0 0 6px;color:var(--vscode-descriptionForeground)}.by b{color:var(--vscode-foreground)}
.chips{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px}.chip{font-size:10px;font-weight:700;text-transform:uppercase;border-radius:3px;padding:0 5px;color:var(--vscode-badge-foreground);background:var(--vscode-badge-background)}
.chip.warn{background:var(--vscode-charts-orange,#d18616);color:#fff}.chip.no{background:var(--vscode-charts-red,#d13438);color:#fff}
.box{border:1px solid var(--vscode-widget-border,#8884);border-radius:6px;padding:8px;margin:0 0 10px}.box h2{font-size:12px;margin:0 0 4px}
.note{border-left:3px solid var(--vscode-charts-orange,#d18616);padding:4px 8px;margin:0 0 10px}.warn{color:var(--vscode-errorForeground)}
.prog{margin:0 0 10px}.bar{height:6px;border-radius:3px;background:var(--vscode-widget-border,#8884);overflow:hidden;margin:4px 0}.bar i{display:block;height:100%;background:var(--vscode-charts-green,#2ea043)}
.unit{margin:0 0 12px}.uh{font-weight:700;margin:0 0 3px}.uh .k{font-weight:400;color:var(--vscode-descriptionForeground)}
.part{white-space:pre-wrap;font-family:var(--vscode-editor-font-family,monospace);font-size:12px;margin:0;padding:2px 6px;border-left:3px solid var(--vscode-charts-orange,#d18616);min-height:1.2em}
.part.seen{border-left-color:var(--vscode-charts-green,#2ea043)}.part.add{background:color-mix(in srgb,var(--vscode-charts-green,#2ea043) 14%,transparent)}
.part.del{background:color-mix(in srgb,var(--vscode-charts-red,#d13438) 14%,transparent);text-decoration:line-through}
.part.ctx{border-left-color:transparent;color:var(--vscode-descriptionForeground)}.gap{color:var(--vscode-descriptionForeground);font-size:11px;margin:2px 0}
.btns{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}button{font:inherit;padding:4px 10px;border-radius:4px;border:1px solid var(--vscode-button-background);background:none;color:var(--vscode-textLink-foreground);cursor:pointer;max-width:100%}
button.pri{background:var(--vscode-button-background);color:var(--vscode-button-foreground);font-weight:600}button.ok{background:var(--vscode-charts-green,#2ea043);border-color:var(--vscode-charts-green,#2ea043);color:#fff;font-weight:600}
button:disabled{opacity:.5;cursor:default}fieldset{border:1px solid var(--vscode-widget-border,#8884);border-radius:6px;margin:0 0 8px;padding:6px 8px}label{display:block;margin:2px 0}`;

const JS = String.raw`
const api=acquireVsCodeApi(),S=JSON.parse(document.getElementById('d').textContent),root=document.getElementById('root');
const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e};
const post=(type,x)=>api.postMessage({type,id:S.id,key:S.key,...(x||{})});
const btn=(t,cls,type,x)=>{const b=el('button',cls,t);b.dataset.k=type;b.onclick=()=>post(type,x);return b};
const when=(s)=>{const d=new Date(s);return isNaN(d)?'':d.toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' CT'};
const d=S.data,P=S.plan,seen=new Set(S.seen||[]),need=new Set((P?P.required:[]).filter(x=>!seen.has(x)));
const total=P?P.required.length:0;
let approve=null,left=null,barI=null;
function progress(){const n=need.size;if(left)left.textContent=n?n+' of '+total+' parts still to read':'Everything has been shown ('+total+' of '+total+' parts)';
  if(barI)barI.style.width=(total?Math.round(100*(total-n)/total):100)+'%';if(approve)approve.disabled=!!n||!S.canDecide;
  for(const b of document.querySelectorAll('[data-k="next"]'))b.disabled=!n}
function draw(){
  if(S.error)root.append(el('p','warn','Enterprise could not be read ('+S.error+').'+(d?' Showing the last view.':'')));
  if(!d){root.append(el('p','',S.error?'Nothing to show yet.':'Loading...'),btn('Refresh','','refresh'));return}
  root.append(el('h1','',d.name));
  const ch=el('div','chips');ch.append(el('span','chip','Library '+d.type),el('span','chip',P.update?'update to version '+((d.live&&d.live.versionNumber)||'?'):'new'),el('span','chip'+(d.status==='submitted'?'':' warn'),d.status.replace(/_/g,' ')));
  const nf=d.check.findings.length;ch.append(el('span','chip'+(d.check.blocked?' no':nf?' warn':''),d.check.blocked?'blocked by the check':nf?nf+' warning'+(nf>1?'s':''):'check passed'));root.append(ch);
  const by=el('p','by');by.append('Shared by ',el('b','',d.fromName||'Name not on record'),d.submittedAt?' · '+when(d.submittedAt):'');root.append(by);
  if(S.notice)root.append(el('p','note',S.notice));
  if(d.status!=='submitted')root.append(el('p','note',S.statusText));
  if(S.own)root.append(el('p','note','You shared this, so someone else decides it. Nothing here can approve, send back or reject it.'));
  if(S.pending)root.append(el('p','note warn',S.pending));
  const ck=el('div','box');ck.append(el('h2','','Safety check'));
  if(!nf)ck.append(el('div','',d.check.blocked?'Blocked.':'Nothing found.'));for(const f of S.findings)ck.append(el('div',f.block?'warn':'',f.text));root.append(ck);
  const pr=el('div','prog');left=el('div','');const bar=el('div','bar');barI=el('i');bar.append(barI);
  pr.append(left,bar);const nb=el('div','btns');const nx=btn('Next part to read','','next');nx.onclick=next;nb.append(nx);
  if(P.update)nb.append(btn(S.mode==='full'?'Show only the changes':'Full version','','full'));pr.append(nb);root.append(pr);
  if(P.update&&S.mode!=='full')root.append(el('p','sub','Only what changed against the live version is shown. Approve turns on once every changed part has been shown.'));
  if(S.mode==='full')root.append(el('p','note','The full new version, for reference. Approve counts the changed parts: switch back to read them.'));
  for(const u of S.mode==='full'?S.full:P.units)root.append(unitBox(u));
  const dec=el('div','box');dec.append(el('h2','','Decide'));
  if(S.canDecide){const fs=el('fieldset');fs.append(el('legend','','Who may use it once approved'));
    for(const [v,t] of [['employees','Employees only'],['employees_and_interns','Employees and interns']]){const l=el('label'),r=el('input');r.type='radio';r.name='aud';r.value=v;r.checked=S.audience===v;r.dataset.k='aud-'+v;
      r.onchange=()=>post('aud',{audience:v});l.append(r,' '+t+(v===d.audienceDefault?(P.update?' (the live version\'s audience)':' (starts here for a new item)'):''));fs.append(l)}
    dec.append(fs)}
  const b=el('div','btns');
  if(S.canDecide){approve=el('button','ok','Approve');approve.dataset.k='approve';approve.title='Turns on once every part has been shown. Then confirm in VS Code.';
    approve.onclick=(e)=>{if(e.detail===0&&lastKey==='Enter')return;post('approve',{audience:S.audience})};
    b.append(approve,btn('Send back','','sendback'),btn('Reject','','reject'))}
  if(S.pending)b.append(btn('Try again','ok','retry'));
  b.append(btn('Investigate in a tab','','review'),btn('Refresh','','refresh'));dec.append(b);root.append(dec);progress()}
function unitBox(u){const w=el('div','unit');const h=el('div','uh');h.append(u.label,el('span','k',' · '+u.kind+(u.change==='new'?'':' · '+u.change)));w.append(h);
  if(u.change==='same'){w.append(el('div','gap','Unchanged.'));return w}
  for(const p of u.parts){if(p.op==='gap'){w.append(el('div','gap','· · · unchanged lines · · ·'));continue}
    const e=el('pre','part '+p.op+(p.id&&seen.has(p.id)?' seen':''),p.text===''?'(empty)':p.text);if(p.id&&S.mode!=='full')e.dataset.r=p.id;w.append(e)}
  return w}
// ---- D4: what has been on screen ----
let lastKey='';
addEventListener('keydown',e=>{lastKey=e.key;if(e.key==='Enter'){if(e.target&&e.target.dataset&&e.target.dataset.k==='approve'){e.preventDefault();e.stopImmediatePropagation()}}},true);
const hist=new Map(),cover=new Map(),vis=new Set();let fresh=[];
function next(){const id=[...need][0];const e=id&&document.querySelector('[data-r="'+CSS.escape(id)+'"]');if(e)e.scrollIntoView({block:'start'})}
function covered(c,h){c.sort((a,b)=>a[0]-b[0]);let at=0;for(const [a,b] of c){if(a>at+1)return false;at=Math.max(at,b)}return at>=h-1}
function tick(){const t=performance.now();
  if(document.hidden||!need.size){hist.clear();return}
  const vh=innerHeight;
  for(const id of vis){if(!need.has(id))continue;const e=document.querySelector('[data-r="'+CSS.escape(id)+'"]');if(!e)continue;
    const r=e.getBoundingClientRect(),a=Math.max(0,-r.top),b=Math.min(r.height,vh-r.top);
    let h=hist.get(id);if(b<=a){hist.delete(id);continue}
    if(!h||(h.length&&t-h[h.length-1].t>250))h=[];h.push({t,a,b,H:r.height});
    while(h.length>1&&h[1].t<=t-DWELL)h.shift();hist.set(id,h);
    if(h[0].t>t-DWELL)continue;
    let ia=0,ib=Infinity;for(const s of h){if(s.H!==r.height){ia=1;ib=0;break}ia=Math.max(ia,s.a);ib=Math.min(ib,s.b)}
    if(ib<=ia)continue;let c=cover.get(id);if(!c||c.H!==r.height){c=[];c.H=r.height;cover.set(id,c)}
    c.push([ia,ib]);if(covered(c,r.height)){need.delete(id);seen.add(id);e.classList.add('seen');fresh.push(id)}}
  if(fresh.length){post('seen',{parts:fresh});fresh=[];progress()}}
const io=new IntersectionObserver(es=>{for(const x of es){const id=x.target.dataset.r;if(x.isIntersecting)vis.add(id);else{vis.delete(id);hist.delete(id)}}});
// A resize, zoom or font change re-wraps the text: pixels seen before mean nothing now. Finished ranges stay.
addEventListener('resize',()=>{hist.clear();cover.clear()});
draw();for(const e of document.querySelectorAll('[data-r]'))io.observe(e);setInterval(tick,50);
const st=api.getState&&api.getState();if(st&&st.key===S.key&&st.mode===S.mode)scrollTo(0,st.y||0);
addEventListener('scroll',()=>{if(api.setState)api.setState({key:S.key,mode:S.mode,y:scrollY})},{passive:true});
`;

module.exports = { page, DWELL };
