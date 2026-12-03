// Test-level test data: create once in setup(), share with all VUs, delete in teardown().
//
// Run:  k6 run tests/02-setup-teardown.js
//
// Use this for FIXTURES that every virtual user needs but nobody should modify, e.g. a product
// catalog or an account to read from. For data created DURING a journey, use the per-iteration
// Cleanup stack instead (see tests/user-journey.js). Here's why:
//
//   ⚠ VUs don't share memory. Each VU, setup() and teardown() runs in its own JS runtime.
//     If default() pushes created IDs into a global array, teardown() sees an EMPTY array.
//     The only data that flows between stages is setup()'s return value, which is passed
//     (as a read-only copy) to default() and teardown().
//
// When does teardown() run?
//   - After the test finishes normally, and after a threshold with abortOnFail stops it.
//   - After a single Ctrl+C (pressing Ctrl+C twice kills k6 immediately; nothing runs).
//   - NOT if setup() throws. That's why setup() below cleans up after itself on failure.
//   - NOT with `k6 run --no-teardown` (handy for debugging the data a test created).
import { check, fail } from 'k6';
import * as api from '../lib/api.js';
import { Cleanup } from '../lib/cleanup.js';
import { think, json, randomItem } from '../lib/utils.js';
import { buildSummary, withEndpointMetrics } from '../lib/summary.js';

const SEED_RATINGS = 5;

export const options = {
  vus: 5,
  duration: '20s',
  setupTimeout: '30s',     // default 60s
  teardownTimeout: '30s',  // default 60s
  thresholds: withEndpointMetrics(api.ENDPOINTS, {
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    cleanup_success: ['rate==1'],
  }),
};

// ---- setup: runs once, before any VU starts ---------------------------------
export function setup() {
  // Unique per run, so parallel runs or leftovers from an old run don't collide.
  const runId = `${Date.now().toString(36)}`;
  const username = `k6_fixture_${runId}`;
  const password = 'Sup3rSecret!';

  // If setup fails halfway, teardown() will NOT run, so undo what was created so far.
  const undo = new Cleanup('00 Setup rollback');
  try {
    check(api.registerUser(username, password), { 'setup: user created': (r) => r.status === 201 }) || fail('register failed');
    const token = json(api.login(username, password), 'token') || fail('login failed');
    undo.add('logout', () => api.logout(token));

    const ratingIds = [];
    for (let i = 0; i < SEED_RATINGS; i++) {
      const res = api.ratePizza(token, i + 1, 1 + (i % 5));
      const id = json(res, 'id');
      // Register the undo the moment the resource exists, before any check that could fail.
      if (id !== undefined) {
        undo.add('delete seed rating', () => api.deleteRating(token, id), { context: `id=${id}` });
      }
      if (res.status !== 201 || id === undefined) fail(`seed rating ${i} failed: ${res.status}`);
      ratingIds.push(id);
    }

    console.log(`setup: created fixture user ${username} with ratings ${ratingIds.join(', ')}`);
    return { token, ratingIds, username }; // -> passed to default() and teardown()
  } catch (e) {
    undo.run();
    throw e;
  }
}

// ---- VU code: reads the shared fixtures --------------------------------------
export default function (data) {
  const id = randomItem(data.ratingIds);
  const res = api.getRating(data.token, id);
  check(res, {
    'fixture rating: status 200': (r) => r.status === 200,
    'fixture rating: right id': (r) => json(r, 'id') === id,
  });
  think();
}

// ---- teardown: runs once, after all VUs finish --------------------------------
export function teardown(data) {
  const cleanup = new Cleanup('99 Teardown');
  // Registered in creation order; Cleanup runs them in reverse (ratings first, logout last).
  cleanup.add('logout', () => api.logout(data.token));
  for (const id of data.ratingIds) {
    cleanup.add('delete seed rating', () => api.deleteRating(data.token, id), { context: `id=${id}` });
  }
  cleanup.run();

  // Optional: verify nothing is left behind. The fixture token was just logged out,
  // so log in again to look.
  const token = json(api.login(data.username, 'Sup3rSecret!'), 'token');
  const left = json(api.listRatings(token), 'ratings') || [];
  check(left, { 'teardown: no fixture ratings left': (r) => r.length === 0 });
  api.logout(token);
  console.log(`teardown: removed ${data.ratingIds.length} seed ratings, ${left.length} left`);
}

export const handleSummary = buildSummary('setup-teardown', api.ENDPOINTS);
