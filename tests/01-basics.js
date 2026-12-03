// k6 basics in one file. Read top to bottom.
//
// Run:  k6 run tests/01-basics.js
//
// Every k6 script has (up to) 4 lifecycle stages:
//   1. init code   - top level of the file. Runs once per VU. Imports, options, test data.
//   2. setup()     - runs ONCE before the test. Its return value is passed to default() and teardown().
//   3. default()   - the "VU code". Each virtual user (VU) runs it in a loop (one loop = one iteration).
//   4. teardown()  - runs ONCE after the test.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { BASE_URL } from '../config/env.js';
import { buildSummary } from '../lib/summary.js';

// ---- 1. init / options ------------------------------------------------------
export const options = {
  vus: 3,            // 3 concurrent virtual users...
  duration: '15s',   // ...each looping default() for 15 seconds.

  // Thresholds = pass/fail criteria (SLOs). If any fails, k6 exits with code 99,
  // which fails a CI pipeline.
  thresholds: {
    http_req_failed: ['rate<0.01'],                  // < 1% of requests may fail
    http_req_duration: ['p(95)<500', 'p(99)<1000'],  // 95% under 500ms, 99% under 1s
    checks: ['rate>0.99'],                           // > 99% of checks must pass
  },
};

// ---- 2. setup ---------------------------------------------------------------
export function setup() {
  const res = http.get(`${BASE_URL}/ready`);
  if (res.status !== 200) {
    throw new Error(`API at ${BASE_URL} is not ready (status ${res.status})`);
  }
  return { startedAt: new Date().toISOString() };
}

// ---- 3. VU code -------------------------------------------------------------
export default function () {
  const res = http.get(`${BASE_URL}/api/quotes`);

  // Checks are assertions that DON'T stop the test; they are counted
  // and reported as a pass rate (and can be used in thresholds, see above).
  check(res, {
    'status is 200': (r) => r.status === 200,
    'response is JSON': (r) => (r.headers['Content-Type'] || '').includes('application/json'),
    'has at least one quote': (r) => r.json('quotes').length > 0,
    'responds under 300ms': (r) => r.timings.duration < 300,
  });

  sleep(1); // think time: without it each VU would hammer the API as fast as possible.
}

// ---- 4. teardown ------------------------------------------------------------
export function teardown(data) {
  console.log(`Test started at ${data.startedAt} finished.`);
}

// ---- reporting --------------------------------------------------------------
// Writes reports/basics.html (+ .json, .junit.xml) and prints the console summary.
export const handleSummary = buildSummary('basics');
