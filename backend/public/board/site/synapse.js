// The SYNAPSE page (CC-20261201-hn2n): how many people are live, and the right key for a Mac. The page works without it.
(function () {
  'use strict';
  if (/Mac/.test(navigator.platform || '')) {
    document.querySelectorAll('kbd[data-cmd]').forEach(function (k) { k.textContent = 'Cmd+Shift+P'; });
  }
  var pill = document.getElementById('live'), text = document.getElementById('livetext');
  function check() {
    if (document.hidden) return;
    var stop = new AbortController(), timer = setTimeout(function () { stop.abort(); }, 8000);
    fetch('/api/board/download/live', { signal: stop.signal })
      .then(function (r) { if (!r.ok) throw new Error('live ' + r.status); return r.json(); })
      .then(function (d) {
        if (typeof d.live !== 'number') throw new Error('live: unexpected answer');
        text.textContent = d.live === 0 ? 'Be the first one live' : d.live === 1 ? '1 person is live right now' : d.live + ' people are live right now';
        pill.hidden = false;
      })
      .catch(function (e) { pill.hidden = true; console.warn('Live count not available:', e.name); }) // hidden, never a wrong number
      .finally(function () { clearTimeout(timer); });
  }
  check();
  setInterval(check, 30000);
  document.addEventListener('visibilitychange', check);
})();
