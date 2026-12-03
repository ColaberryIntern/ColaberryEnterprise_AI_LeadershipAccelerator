/**
 * The Weekly Live presenter cockpit and the lobby's Copy link script (WL9.6), added to every Studio deck.
 *
 * Both were written for Ep 2 and Ep 3 as hand patches on the saved HTML (Ali, 2026-11-30), so a rebuild
 * dropped them. They live here so the generated deck always has them.
 *
 * Why the cockpit is a transform of the rendered page and not a change to deckScript.ts: deckScript() must
 * stay equal to the Accelerator's hand-built Session 3 script (the drift test in deck.test.ts), and the
 * Accelerator's own decks keep the narrow presenter window. Each replacement must match exactly once, or
 * the render fails loudly (a silent miss would ship a deck without the cockpit); a second run changes nothing.
 *
 * The cockpit: the presenter window opens full width with four columns, each scrolling on its own:
 * the presenter notes (unchanged), the class chat (the check-in page with its chat opened), what attendees
 * see (the check-in page), and the Studio Live tab. All are same-origin pages framed by the presenter window.
 */
const once = (html: string, from: string, to: string): string => {
  const n = html.split(from).length - 1;
  if (n !== 1) throw new Error(`deck cockpit: expected 1 of ${JSON.stringify(from.slice(0, 60))}, found ${n}`);
  return html.replace(from, () => to);
};

const CSS = "'html,body{height:100%}body{overflow:hidden}.cockpit{display:grid;grid-template-columns:1fr 1fr 1fr 2fr;height:100vh}"
  + '.c1{position:relative;overflow-y:auto;height:100vh;min-width:0}.c1 .nav{position:sticky;left:auto;right:auto}'
  + '.pane{display:flex;flex-direction:column;height:100vh;border-left:2px solid #22324d;min-width:0}'
  + '.pane h4{margin:0;padding:8px 12px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#9fb3c8;background:#0f1a2e;display:flex;gap:8px;align-items:center;min-height:40px;box-sizing:border-box}'
  + '.pane h4 button{margin-left:auto;font-size:11px;padding:4px 10px;letter-spacing:0;text-transform:none}'
  + ".pane iframe{flex:1;border:0;width:100%;background:#fff}'";

const WIRE = `
  /* ---- presenter cockpit: chat, attendee view and the Studio Live tab beside the notes (WL9.6) ---- */
  var cockpitTimer = null, liveOpened = false, chatStyled = false, lastChatReload = 0;
  function paneDoc(id){ try { var f = pw.document.getElementById(id); return f && f.contentDocument; } catch (e) { return null; } }
  function wireCockpit(){
    var base = '';
    try { base = new URL(K.checkinUrl || K.liveStateUrl || location.href).origin; } catch (e) { base = ''; }
    var d = pw.document;
    if (K.checkinUrl) { d.getElementById('cbChat').src = K.checkinUrl; d.getElementById('cbView').src = K.checkinUrl; }
    if (base && K.sessionId) d.getElementById('cbLive').src = base + '/admin/live/studio/' + K.sessionId;
    liveOpened = false; chatStyled = false;
    if (cockpitTimer) clearInterval(cockpitTimer);
    cockpitTimer = setInterval(function(){
      if (!pw || pw.closed) { clearInterval(cockpitTimer); return; }
      var live = paneDoc('cbLive');
      if (live && !liveOpened) { var t = live.getElementById('ws-tab-live'); if (t) { t.click(); liveOpened = true; } }
      var chat = paneDoc('cbChat'), view = paneDoc('cbView');
      if (!chat) return;
      var panel = chat.querySelector('[data-testid="chat-panel"]'), fab = chat.querySelector('[data-testid="chat-open"]');
      if (!panel && fab) fab.click();
      if (panel && !chatStyled && chat.head) { var st = chat.createElement('style'); st.textContent = '.cbchat-panel{position:fixed!important;inset:0!important;width:100%!important;max-width:none!important;height:100%!important;max-height:none!important;border-radius:0!important;z-index:9999!important}.cbchat-close{display:none!important}'; chat.head.appendChild(st); chatStyled = true; }
      // Checked in on the attendee pane but the chat pane still shows the form: reload it once to pick up the pass.
      var viewIn = view && (view.querySelector('[data-testid="chat-open"]') || view.querySelector('[data-testid="chat-panel"]'));
      if (!panel && !fab && viewIn && Date.now() - lastChatReload > 10000) { lastChatReload = Date.now(); chatStyled = false; try { chat.location.reload(); } catch (e) { pw.document.getElementById('cbChat').src = K.checkinUrl; } }
    }, 1500);
  }
  function openPresenter(){`;

const BODY_OLD = `'</style></head><body><div id="pv"></div><div class="nav"><button data-nav="-1">◀ Back</button><button class="pri" data-nav="1">Next ▶</button></div></body></html>'`;
const BODY_NEW = `'</style></head><body><div class="cockpit"><div class="c1"><div id="pv"></div><div class="nav"><button data-nav="-1">◀ Back</button><button class="pri" data-nav="1">Next ▶</button></div></div>`
  + '<div class="pane"><h4>Class chat</h4><iframe id="cbChat" title="Class chat"></iframe></div>'
  + '<div class="pane"><h4>What attendees see<button data-reload="cbView">Reload</button></h4><iframe id="cbView" title="What attendees see"></iframe></div>'
  + `<div class="pane"><h4>Live room: questions, pulse, moments<button data-reload="cbLive">Reload</button></h4><iframe id="cbLive" title="Live room"></iframe></div></div></body></html>'`;

/** Add the cockpit to a rendered Studio deck. Idempotent. */
export function withCockpit(html: string): string {
  if (html.includes('function wireCockpit')) return html;
  let out = html;
  out = once(out, "'.live{font-size:12px;color:#9fb3c8;margin-left:auto}';", `'.live{font-size:12px;color:#9fb3c8;margin-left:auto}' + ${CSS};`);
  out = once(out, '\n  function openPresenter(){', WIRE);
  out = once(out, "var w = Math.max(340, Math.round(sw / 5));\n    pw = window.open('', 'cb-presenter-wl', 'popup=yes,width=' + w + ',height=' + sh + ',left=' + (sw - w) + ',top=0');",
    "var w = sw;\n    pw = window.open('', 'cb-presenter-wl', 'popup=yes,width=' + w + ',height=' + sh + ',left=0,top=0');\n    try { if (pw) { pw.moveTo(0, 0); pw.resizeTo(w, sh); } } catch (e) { /* the browser may refuse; the window still works */ }");
  out = once(out, "if (!pw.document.getElementById('pv')) {", "if (!pw.document.querySelector('.cockpit')) {");
  out = once(out, BODY_OLD, BODY_NEW);
  out = once(out, "pw.document.addEventListener('click', onPresenterClick);\n    }", "pw.document.addEventListener('click', onPresenterClick);\n      wireCockpit();\n    }");
  out = once(out, 'function onPresenterClick(e){', "function onPresenterClick(e){\n    var rl = e.target.closest('[data-reload]'); if (rl) { var f = pw.document.getElementById(rl.getAttribute('data-reload')); if (f) { f.src = f.src; if (f.id === 'cbLive') liveOpened = false; } return; }");
  return out;
}

/**
 * The lobby's "Copy link for the Zoom chat" button and click-to-copy link (Ali, 2026-11-30: clicking the
 * plain-text link advanced the deck). Capture phase, so the click never reaches click-to-advance.
 */
export const COPY_LINK_SCRIPT = '<script>(function(){'
  + 'function copy(t){if(navigator.clipboard&&navigator.clipboard.writeText){return navigator.clipboard.writeText(t).catch(function(){return legacy(t);});}return legacy(t);}'
  + 'function legacy(t){var a=document.createElement("textarea");a.value=t;a.style.position="fixed";a.style.opacity="0";document.body.appendChild(a);a.select();var ok=false;try{ok=document.execCommand("copy");}catch(e){ok=false;}a.remove();return ok?Promise.resolve():Promise.reject(new Error("copy failed"));}'
  + 'document.addEventListener("click",function(e){var el=e.target&&e.target.closest&&e.target.closest("[data-copycheckin]");if(!el)return;'
  + 'e.preventDefault();e.stopImmediatePropagation();var K=window.__KITLIVE__||{};var url=K.checkinUrl;var b=document.querySelector("button[data-copycheckin]");if(!url||!b)return;'
  + 'var label="Copy link for the Zoom chat";copy(url).then(function(){b.textContent="Copied. Paste it in the Zoom chat";},function(){b.textContent="Could not copy. Select the link above";})'
  + '.then(function(){setTimeout(function(){b.textContent=label;},2500);});},true);'
  + '})();</script>';

export const COPY_LINK_MARKUP = '<div class="url" data-checkin data-copycheckin title="Click to copy the link" style="cursor:copy"></div>'
  + '<button type="button" data-copycheckin style="margin-top:1.2vh;font:inherit;font-weight:800;font-size:clamp(13px,1.2vw,17px);border:0;border-radius:999px;padding:10px 18px;background:#E3202B;color:#fff;cursor:pointer">Copy link for the Zoom chat</button>';

/** Nine agenda rows stay on a small laptop screen (Ep 3). Appended after the template CSS (deck.test.ts drift rule). */
export const TIGHT_AGENDA_CSS = '.agrow{padding:.65vh 1.4vw;margin:.5vh 0}.agrow .n{width:34px;height:34px;font-size:16px}';
