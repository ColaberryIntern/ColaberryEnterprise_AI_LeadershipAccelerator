/**
 * The live class survey part of the in-deck script (WL5.6). Inserted inside deckScript()'s closure, so it
 * uses that closure's slides, i, K, LIVE, pstate, esc, bump, copyText, CLAUDE, broadcast, render and
 * renderPresenter. Plain ES5, like the rest of the deck script.
 *
 * A survey slide (section[data-survey]) shows the question, a live word chart (size = how many people
 * gave that answer, color = the order answers first appeared), a KPI strip, and Lock / Reopen / Build the
 * prompt. The chart reads `${K.surveyUrl}/${key}` every poll (2.5 s); words are keyed by their text so
 * a word that grows or shrinks animates in place. "Build the prompt" locks answers first, so the prompt
 * (built on the server from exactly the words returned) matches the chart that stays on screen.
 */
export const SURVEY_COLORS = ['#FB2832', '#367895', '#5BA63C', '#E8920C', '#7B4FA0', '#0F7C8A', '#B5306B', '#556B2F'];

export function deckSurveyScript(): string {
  return `
  /* ================= live class survey (WL5.6) ================= */
  var SV = {}; // key -> latest results from the server
  var SCOL = ${JSON.stringify(SURVEY_COLORS)};
  slides.forEach(function(s){
    if (!s.dataset.survey) return;
    s.innerHTML =
      '<div class="pollhead"><div class="wordmark white"></div><span class="plabel">● Class survey</span><span class="pstate">Answers open</span>' + (LIVE ? '' : '<span class="pnolive">rehearsal · live answers off</span>') +
      '<span class="spacer"></span><div class="qrmini"><div class="q">' + (K.qrSvg || '') + '</div><span>scan to<br>answer</span></div></div>' +
      '<div class="pq">' + esc(s.dataset.q) + '</div>' +
      '<div class="pvoted"><b data-answered>0</b> answered · 5 words or less, on your phone or computer</div>' +
      '<div class="wchart" data-wchart><div class="wempty">The first answers will appear here.</div></div>' +
      '<div class="skpis" data-skpis></div>' +
      '<div class="pctrl"><button class="pbtn" data-act="lock">🔒 Close answers</button><button class="pbtn" data-act="reopen" style="display:none">↩ Reopen</button><button class="pbtn primary" data-sact="prompt">✨ Build the prompt</button></div>' +
      '<div class="pcard sprompt" data-sprompt style="display:none"><div class="ph"><span>Prompt built from the answers on screen</span></div><pre data-sptext></pre>' +
      '<div class="pf"><a class="runbtn" data-sclaude target="_blank" rel="noopener">▶ Open in Claude</a><button class="runbtn ghost" data-sact="copy">Copy</button></div></div>';
  });
  function surveyQuestion(s){
    var st = pstate[s.dataset.survey] || 'voting';
    return { key: s.dataset.survey, kind: 'survey', q: s.dataset.q, ask: s.dataset.ask || '', options: [], answer: null, revealed: false, theater: { state: st } };
  }
  function fetchSurvey(){
    var s = slides[i]; if (!LIVE || !K.surveyUrl || !s.dataset.survey) return;
    var key = s.dataset.survey;
    fetch(K.surveyUrl + '/' + encodeURIComponent(key) + '?t=' + encodeURIComponent(K.token), { headers: { Accept: 'application/json' } })
      .then(function(r){ return r.ok ? r.json() : null; })
      .then(function(d){ if (d && d.key === key) { SV[key] = d; renderSurvey(s); renderPresenter(); } })
      .catch(function(){});
  }
  function pct(n){ return n == null ? '-' : n + '%'; }
  function renderSurvey(s){
    var key = s.dataset.survey, st = pstate[key] || 'voting', d = SV[key];
    var badge = s.querySelector('.pstate');
    badge.className = 'pstate ' + st; badge.textContent = st === 'voting' ? 'Answers open' : '🔒 Answers closed';
    s.querySelector('[data-act="lock"]').style.display = st === 'voting' ? '' : 'none';
    s.querySelector('[data-act="reopen"]').style.display = st === 'voting' ? 'none' : '';
    var box = s.querySelector('[data-sprompt]');
    if (box.style.display !== 'none' && st === 'voting') { box.style.display = 'none'; s.classList.remove('prompting'); }
    if (!d) return;
    var a = s.querySelector('[data-answered]'); if (a.textContent !== String(d.kpis.answered)) { a.textContent = d.kpis.answered; bump(a); }
    var chart = s.querySelector('[data-wchart]'), words = d.words || [];
    var max = words.length ? words[0].count : 1, keep = {};
    var empty = chart.querySelector('.wempty'); if (empty) empty.style.display = words.length ? 'none' : '';
    words.forEach(function(w, n){
      var el = chart.querySelector('[data-w="' + CSS.escape(w.text) + '"]');
      if (!el) { el = document.createElement('span'); el.className = 'w'; el.setAttribute('data-w', w.text); el.textContent = w.text; el.style.fontSize = '1vh'; chart.appendChild(el); void el.offsetWidth; }
      el.style.fontSize = (2.4 + 6.2 * Math.sqrt(w.count / max)).toFixed(2) + 'vh';
      el.style.color = SCOL[w.order % SCOL.length];
      el.style.order = n;
      el.title = w.count + (w.count === 1 ? ' person' : ' people');
      keep[w.text] = 1;
    });
    [].slice.call(chart.querySelectorAll('.w')).forEach(function(el){ if (!keep[el.getAttribute('data-w')]) el.parentNode.removeChild(el); });
    var k = d.kpis;
    s.querySelector('[data-skpis]').innerHTML =
      '<div><b>' + k.answered + ' of ' + k.checkedIn + '</b><span>answered</span></div>' +
      '<div><b>' + pct(k.responseRate) + '</b><span>response rate</span></div>' +
      '<div><b>' + (k.perMinute == null ? '-' : k.perMinute) + '</b><span>answers a minute</span></div>' +
      '<div><b>' + k.distinct + '</b><span>different answers</span></div>' +
      '<div><b>' + pct(k.topShare) + '</b><span>gave the top answer</span></div>' +
      '<div><b>' + (k.medianSeconds == null ? '-' : k.medianSeconds + 's') + '</b><span>median time to answer</span></div>' +
      '<div><b>' + k.changed + '</b><span>changed their answer</span></div>';
  }
  function showSurveyPrompt(s){
    var d = SV[s.dataset.survey], box = s.querySelector('[data-sprompt]');
    var text = d && d.prompt ? d.prompt : '';
    s.querySelector('[data-sptext]').textContent = text || 'No answers yet: wait for the first answers, then build the prompt.';
    s.querySelector('[data-sclaude]').style.display = text ? '' : 'none';
    if (text) s.querySelector('[data-sclaude]').href = CLAUDE + encodeURIComponent(text);
    box.style.display = 'block'; s.classList.add('prompting');
  }
  function surveyAct(act){
    var s = slides[i]; if (!s.dataset.survey) return;
    if (act === 'prompt') {
      // Close answers first, so the prompt matches the words that stay on screen.
      if ((pstate[s.dataset.survey] || 'voting') === 'voting') { pstate[s.dataset.survey] = 'locked'; broadcast(); }
      var done = function(){ renderSurvey(s); showSurveyPrompt(s); renderPresenter(); };
      if (LIVE && K.surveyUrl) {
        fetch(K.surveyUrl + '/' + encodeURIComponent(s.dataset.survey) + '?t=' + encodeURIComponent(K.token), { headers: { Accept: 'application/json' } })
          .then(function(r){ return r.ok ? r.json() : null; }).then(function(d){ if (d) SV[s.dataset.survey] = d; done(); }).catch(done);
      } else done();
    } else if (act === 'copy') {
      var d = SV[s.dataset.survey]; if (d && d.prompt) copyText(d.prompt, s.querySelector('[data-sact="copy"]'));
    }
  }
  function surveyPresenterBox(s){
    var st = pstate[s.dataset.survey] || 'voting', d = SV[s.dataset.survey];
    var top = d && d.words.length ? d.words.slice(0, 3).map(function(w){ return esc(w.text) + ' (' + w.count + ')'; }).join(', ') : 'no answers yet';
    return '<div class="box pollb"><div class="lab">Class survey · ' + (d ? d.kpis.answered + ' of ' + d.kpis.checkedIn : 0) + ' answered · ' + (st === 'voting' ? 'open' : 'closed') + '</div>' +
      '<div>Top: ' + top + '</div>' +
      '<div class="btns">' + (st === 'voting' ? '<button data-pact="lock">🔒 Close</button>' : '<button data-pact="reopen">↩ Reopen</button>') + '<button class="pri" data-psact="prompt">✨ Build the prompt</button></div></div>';
  }
`;
}
