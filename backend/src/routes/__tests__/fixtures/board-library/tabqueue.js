'use strict';
// One queue for every board action that opens or types in a Claude tab (D13, LB1.3, CC-20261201-hn2n).
// Before this, only request tabs waited for each other, so another action looking for "its" new tab could find the tab
// Use had just opened and press Enter in it. Now each action takes one turn, first come first served, from before it
// opens or chooses a tab until it has finished typing or stopped.
//   - A turn inside a turn is the same turn (Brief opens its tab through go(), which needs a turn too).
//   - An error always ends the turn; it is passed on to the caller and never blocks the next one.
//   - openClaude() is the only way to open a Claude tab, and anything that types calls must() first: both refuse to run
//     outside a turn, and tabqueuetest.js fails if new code opens a tab any other way.
//   - A late tab: if Use's tab has not appeared when its turn ends, no later action may treat a new tab as its own. Until
//     it appears (or LATE_MS passes), late() is true and openWithPrompt only fills its prompt in, never pressing Enter.
// Failure: nothing here retries. A turn that never ends would hold the queue, so every caller's fn has its own limits.
const { AsyncLocalStorage } = require('async_hooks');

const LATE_MS = 2 * 60e3, SETTLE_MS = 30e3;

function createQueue({ now = Date.now, notify = () => {} } = {}) {
  const als = new AsyncLocalStorage();
  let tail = Promise.resolve(), holder = '', lateUntil = 0;
  const waiting = [];
  const q = {
    notify,
    /** Runs fn when every earlier turn has ended. Inside a turn, fn simply runs. */
    async turn(label, fn) {
      if (als.getStore()) return fn();
      let release;
      const mine = new Promise((r) => { release = r; });
      const before = tail;
      tail = before.then(() => mine);
      if (holder || waiting.length) q.notify(`Waiting for "${holder || waiting[0]}" to finish in its Claude tab before "${label}".`);
      waiting.push(label);
      await before;
      waiting.splice(waiting.indexOf(label), 1);
      holder = label;
      try { return await als.run({ label }, fn); } finally { holder = ''; release(); }
    },
    inTurn: () => !!als.getStore(),
    /** Throws outside a turn: called right before anything that opens or types in a tab. */
    must(what = 'this') {
      if (!als.getStore()) throw new Error(`${what} must run inside a tab-queue turn (tabqueue.js)`);
    },
    /** Resolves when no turn is running or waiting. Inside a turn it returns at once (waiting would never end). */
    async idle() {
      if (als.getStore()) return;
      let p;
      do { p = tail; await p; } while (p !== tail);
    },
    busy: () => holder || waiting[0] || '',
    /** Use's tab did not appear in its turn: later actions must not take a new tab as theirs for a while. */
    /** ms: how long no new tab may be taken as an action's own. Never shortens a mark already set. */
    markLate(ms = LATE_MS) { lateUntil = Math.max(lateUntil, now() + ms); },
    clearLate() { lateUntil = 0; },
    late: () => now() < lateUntil,
    /** The only way to open a Claude tab: a new one (no id), or an existing one by its id. */
    async openClaude(...args) {
      q.must('Opening a Claude tab');
      return (q.vscode || require('vscode')).commands.executeCommand('claude-vscode.primaryEditor.open', ...args);
    },
  };
  return q;
}

/** The window's one queue. */
const queue = createQueue();
module.exports = { queue, createQueue, LATE_MS, SETTLE_MS };
