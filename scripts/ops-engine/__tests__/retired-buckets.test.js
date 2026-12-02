'use strict';
// Unit tests for the inbound-dispatcher retired-project exclusion.
// Run: node --test scripts/ops-engine/__tests__/retired-buckets.test.js
//
// LandJet (Basecamp bucket 46699826) was retired 2026-11-19. Archiving its
// Basecamp project is a manual step, so until then /projects.json still lists
// it as active. The dispatcher must never answer @CB mentions there.

process.env.BASECAMP_ACCESS_TOKEN = process.env.BASECAMP_ACCESS_TOKEN || 'test-token';

const { test } = require('node:test');
const assert = require('node:assert');
const {
  excludeRetiredBuckets, RETIRED_BUCKETS, WATCHED_BUCKETS_FALLBACK, findNewMentionsByFeed, findNewMentionsByWalk,
} = require('../inbound-dispatcher');

const LANDJET = 46699826;

test('LandJet is registered as retired', () => {
  assert.ok(RETIRED_BUCKETS.has(LANDJET));
});

test('drops a retired bucket from an active project list, keeps the rest in order', () => {
  assert.deepStrictEqual(excludeRetiredBuckets([46697389, LANDJET, 47126345]), [46697389, 47126345]);
});

test('matches a retired bucket given as a string id', () => {
  assert.deepStrictEqual(excludeRetiredBuckets([String(LANDJET), '47346103']), ['47346103']);
});

test('empty and missing input are safe', () => {
  assert.deepStrictEqual(excludeRetiredBuckets([]), []);
  assert.deepStrictEqual(excludeRetiredBuckets(undefined), []);
});

test('the hardcoded fallback list no longer contains LandJet', () => {
  assert.ok(!WATCHED_BUCKETS_FALLBACK.includes(LANDJET));
  assert.ok(WATCHED_BUCKETS_FALLBACK.length > 0);
});

// The tests above only cover the project list, which only the FALLBACK scan uses. CB
// normally reads the account-wide recordings feed, so these run both scans against a fake
// Basecamp (no network, no posts).

const ALI = 17454835;
const ACTIVE = 47126345;

/** Replace fetch for one call, and return what it returned plus the URLs requested. */
async function withFakeBasecamp(routes, run) {
  const realFetch = global.fetch;
  const requested = [];
  global.fetch = async (url) => {
    requested.push(String(url));
    const hit = Object.keys(routes).find((part) => String(url).includes(part));
    const body = hit ? routes[hit] : [];
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) };
  };
  try {
    return { result: await run(), requested };
  } finally {
    global.fetch = realFetch;
  }
}

function mention(id, bucketId, extra = {}) {
  return {
    id, bucket: { id: bucketId }, creator: { id: ALI }, content: '<div>@CB System help</div>',
    created_at: new Date().toISOString(), ...extra,
  };
}

test('PRIMARY scan ignores @CB comments and messages in a retired project, and keeps the rest', async () => {
  const { result } = await withFakeBasecamp({
    'type=Comment': [
      mention(1, LANDJET, { parent: { id: 11 } }),
      mention(2, String(LANDJET), { parent: { id: 12 } }),
      mention(3, ACTIVE, { parent: { id: 13 } }),
    ],
    'type=Message': [mention(4, LANDJET), mention(5, ACTIVE)],
  }, () => findNewMentionsByFeed({ processed: {} }, Date.now() - 3600 * 1000));

  assert.deepStrictEqual(result.map((m) => m.comment.id), [3, 5]);
});

test('FALLBACK scan never opens a retired project', async () => {
  const { requested } = await withFakeBasecamp({
    '/projects.json': [{ id: LANDJET, status: 'active' }, { id: ACTIVE, status: 'active' }],
    [`/projects/${ACTIVE}.json`]: { id: ACTIVE, dock: [] },
  }, () => findNewMentionsByWalk({ processed: {} }, Date.now() - 3600 * 1000));

  assert.ok(requested.some((u) => u.includes(`/projects/${ACTIVE}.json`)));
  assert.ok(!requested.some((u) => u.includes(String(LANDJET))));
});
