// checkNowPage.js - PURE pieces of the "Run the check now" step (GV1.1/GV1.2, Gov Contracts process Release 1).
// No I/O, no requires: checkNow.js does the network and the file. Session CC-20261205-sch1.
//
//   keysFrom(json)          every gws:<uuid> bid key found anywhere in run.json / matched.json, deduped, in order
//   allSettled(results)     true when no bid is still "checking"
//   renderPage(results, o)  the one-page HTML: Recommended / Maybe / Pass (+ Checking, No ZIP), reasons, deadline,
//                           where to act (SYNAPSE vetted bid: Assign), a Brief link per card (the bid's workspace, where
//                           its pursuit Brief is) and, for a check that could not start or read, "Check failed: <reason>,
//                           retry". o: { when, base (default production), starts: the POST's per-bid start results }.
//                           Every value is HTML-escaped.
//   failureLine(start, r)   that "Check failed" text for one bid, or null
(function (root) {
  'use strict';

  const KEY_RE = /gws:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
  const MAX_KEYS = 50;
  const BANDS = [
    { band: 'recommended', title: 'Recommended for submission', color: '#0f7b3f', bg: '#e8f5ee', act: 'Pursue: in SYNAPSE, open the vetted bid and press Assign. It builds the dated project, opens its Basecamp ticket and its own work tab.' },
    { band: 'maybe', title: 'Maybe: needs your read', color: '#9a6700', bg: '#fff8e1', act: 'Open it and decide. If you pursue, Assign it in SYNAPSE like a recommended bid.' },
    { band: 'pass', title: 'Pass', color: '#a40e26', bg: '#fdecee', act: 'Nothing to do unless you disagree; record the pass with recordDecisions.js.' },
    { band: 'checking', title: 'Still checking', color: '#1f4e79', bg: '#eaf2fb', act: 'Leave it; the overnight run is the backup. Run checkNow.js again later to refresh.' },
    { band: 'no_zip', title: 'No ZIP yet', color: '#555', bg: '#f2f2f2', act: 'Upload the ZIP (uploadZips.js), then run the check again.' },
  ];

  function keysFrom(json) {
    const text = typeof json === 'string' ? json : JSON.stringify(json === undefined ? null : json);
    const seen = [];
    for (const m of text.match(KEY_RE) || []) { const k = m.toLowerCase(); if (!seen.includes(k)) seen.push(k); }
    return seen.slice(0, MAX_KEYS);
  }

  function allSettled(results) {
    return Array.isArray(results) && results.length > 0 && results.every((r) => r && r.band !== 'checking');
  }

  const esc = (s) => String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  const BASE = 'https://enterprise.colaberry.ai';
  function briefUrl(base, key) { return String(base || BASE).replace(/\/+$/, '') + '/admin/gov-qualification?gws=' + encodeURIComponent(key); }

  /** A check that could not start, or whose status could not be read: the reason, and what retrying means. */
  function failureLine(start, r) {
    const st = start && start.state;
    if (st === 'failed') return 'Check failed: it could not start (' + (start.errorClass || 'unknown error') + '), retry: run checkNow.js again.';
    if (st === 'exhausted') return 'Check failed: every attempt on this ZIP is used up, retry: upload the ZIP again (a new upload gets fresh attempts), or read it yourself.';
    if (r && r.errorClass) return 'Check failed: the result could not be read (' + r.errorClass + '), retry: run checkNow.js again.';
    return null;
  }

  function card(r, base, start) {
    const days = typeof r.daysLeft === 'number' ? (r.daysLeft < 0 ? 'closed' : r.daysLeft + ' days left') : 'deadline unknown';
    const due = r.closeDate ? esc(String(r.closeDate).slice(0, 10)) + ' (' + days + ')' : days;
    const cov = typeof r.coveragePct === 'number' ? '<span class="pill">' + esc(Math.round(r.coveragePct)) + '% match</span>' : '';
    const reasons = (Array.isArray(r.reasons) ? r.reasons : []).slice(0, 3).map((x) => '<li>' + esc(x) + '</li>').join('');
    const fail = failureLine(start, r);
    return '<div class="card"><div class="t">' + esc(r.title || r.key) + '</div><div class="m">' + esc(r.agency || '') +
      ' &middot; due ' + due + ' ' + cov + '</div>' + (fail ? '<div class="fail">' + esc(fail) + '</div>' : '') + '<ul>' + reasons + '</ul>' +
      '<div class="k"><a href="' + esc(briefUrl(base, r.key)) + '" target="_blank" rel="noopener">Brief</a> &middot; ' + esc(r.key) + '</div></div>';
  }

  function renderPage(results, o) {
    const opts = o || {};
    const rows = Array.isArray(results) ? results : [];
    const starts = new Map((Array.isArray(opts.starts) ? opts.starts : []).filter((x) => x && x.key).map((x) => [String(x.key).toLowerCase(), x]));
    const cardOf = (r) => card(r, opts.base, starts.get(String(r.key || '').toLowerCase()));
    const counts = BANDS.map((b) => ({ ...b, n: rows.filter((r) => r && r.band === b.band).length }));
    const tiles = counts.filter((b) => b.band !== 'no_zip' || b.n > 0)
      .map((b) => '<div class="tile" style="border-color:' + b.color + ';background:' + b.bg + '"><b style="color:' + b.color + '">' + b.n + '</b><span>' + esc(b.title) + '</span></div>').join('');
    const sections = counts.filter((b) => b.n > 0).map((b) => '<section><h2 style="color:' + b.color + '">' + esc(b.title) + ' (' + b.n + ')</h2><p class="act">' + esc(b.act) + '</p>' +
      rows.filter((r) => r && r.band === b.band).map(cardOf).join('') + '</section>').join('');
    const when = esc(opts.when || '');
    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Gov check now ' + when + '</title><style>' +
      'body{font:14px/1.45 -apple-system,Segoe UI,Arial,sans-serif;color:#1a1a1a;margin:24px;max-width:1100px}h1{font-size:22px;margin:0 0 4px}' +
      '.sub{color:#555;margin-bottom:16px}.tiles{display:flex;gap:12px;margin:12px 0 20px}.tile{border:2px solid;border-radius:10px;padding:10px 14px;min-width:150px}' +
      '.tile b{font-size:26px;display:block}h2{font-size:17px;margin:18px 0 4px}.act{margin:0 0 8px;color:#333}' +
      '.card{border:1px solid #ddd;border-radius:8px;padding:10px 12px;margin:8px 0}.t{font-weight:600}.m{color:#555;font-size:13px}' +
      '.fail{color:#a40e26;font-weight:600;margin-top:4px}.k a{color:#1f4e79;font-weight:600}.pill{background:#eef;border-radius:10px;padding:1px 8px;font-size:12px}ul{margin:6px 0 4px 18px;padding:0}.k{color:#999;font-size:11px}' +
      '</style></head><body><h1>Gov bids: check now</h1><div class="sub">' + rows.length + ' bids checked ' + when +
      (allSettled(rows) ? '' : ' &middot; some are still checking; run it again to refresh') + '</div><div class="tiles">' + tiles + '</div>' + sections + '</body></html>';
  }

  const api = { keysFrom, allSettled, renderPage, failureLine, briefUrl, esc, BANDS, MAX_KEYS };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.CheckNowPage = api;
})(this);
