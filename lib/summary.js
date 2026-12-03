// Turns k6's end-of-test summary into report files.
// k6 calls handleSummary() once, after the test, with all metrics/checks/thresholds.
// Docs: https://grafana.com/docs/k6/latest/results-output/end-of-test/custom-summary/
//
// The libraries are vendored in lib/vendor so reports work offline / behind a proxy.
//   - k6-reporter (MIT, benc-uk/k6-reporter 3.0.4) -> standalone HTML report
//   - k6-jslib-summary (AGPL-3.0, grafana v0.1.0)  -> console text + JUnit XML
import { htmlReport } from './vendor/k6-reporter.js';
import { textSummary } from './vendor/k6-summary/text.js';
import { jUnit } from './vendor/k6-summary/junit.js';

// ---------------------------------------------------------------------------
// Per-endpoint metrics
//
// k6 only puts a breakdown by tag (e.g. "duration of GET /api/pizza/{id}") into the
// summary if a threshold exists for it. So for every endpoint we add always-true
// "tracking" thresholds, read the numbers in handleSummary, then strip the tracking
// thresholds out again so they don't clutter the console, HTML and JUnit output.
// ---------------------------------------------------------------------------
const TRACKED = {
  http_req_duration: 'max>=0',
  http_req_failed: 'rate>=0',
  http_reqs: 'count>=0',
};
const TRACKING_EXPRS = new Set(Object.values(TRACKED));

// Metric key for one endpoint, e.g. http_req_duration{method:GET,name:/api/pizza/{id}}.
// Use it to set real per-endpoint SLOs: { [endpointMetric('http_req_duration', ENDPOINTS.login)]: ['p(95)<300'] }
export function endpointMetric(metric, endpoint) {
  return `${metric}{method:${endpoint.method},name:${endpoint.path}}`;
}

// Adds the tracking thresholds for every endpoint to your own thresholds (merging, not overwriting).
export function withEndpointMetrics(endpoints, thresholds = {}) {
  const merged = { ...thresholds };
  for (const ep of Object.values(endpoints)) {
    for (const [metric, expr] of Object.entries(TRACKED)) {
      const key = endpointMetric(metric, ep);
      merged[key] = [...(merged[key] || []), expr];
    }
  }
  return merged;
}

function endpointRows(data, endpoints) {
  return Object.values(endpoints).map((ep) => {
    const m = (metric) => data.metrics[endpointMetric(metric, ep)];
    const dur = m('http_req_duration');
    const failed = m('http_req_failed');
    const reqs = m('http_reqs');

    // Real (non-tracking) thresholds on this endpoint -> SLO column.
    const slos = [];
    for (const metric of Object.keys(TRACKED)) {
      for (const [expr, res] of Object.entries((m(metric) || {}).thresholds || {})) {
        if (!TRACKING_EXPRS.has(expr)) slos.push({ label: `${metric.replace('http_req_', '')} ${expr}`, ok: res.ok });
      }
    }

    const count = reqs ? reqs.values.count : 0;
    return {
      method: ep.method,
      path: ep.path,
      count,
      failed: failed && count ? Math.round(failed.values.rate * count) : 0,
      failedRate: failed && count ? failed.values.rate : 0,
      dur: count && dur ? dur.values : null,
      slos,
    };
  });
}

// Copy of the summary data without the tracking thresholds (and without sub-metrics that only
// existed for tracking), so the standard reports look exactly as if they were never added.
function stripTracking(data) {
  const copy = JSON.parse(JSON.stringify(data));
  for (const [key, metric] of Object.entries(copy.metrics)) {
    if (!metric.thresholds) continue;
    for (const expr of Object.keys(metric.thresholds)) {
      if (TRACKING_EXPRS.has(expr) && key.includes('{')) delete metric.thresholds[expr];
    }
    if (Object.keys(metric.thresholds).length === 0) {
      if (key.includes('{')) delete copy.metrics[key];
      else delete metric.thresholds;
    }
  }
  return copy;
}

// ---------------------------------------------------------------------------
// HTML: an "API Endpoints" tab added in front of the k6-reporter tabs
// ---------------------------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const ms = (v) => (v === undefined || v === null ? '–' : v.toFixed(2));
const METHOD_COLORS = { GET: '#2f9e44', POST: '#1971c2', PUT: '#e67700', PATCH: '#9c36b5', DELETE: '#e03131' };

function endpointsTab(rows) {
  const stats = ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'];
  const body = rows
    .map((r) => {
      const slo = r.slos.length
        ? r.slos.map((s) => `<span class="ep-slo ${s.ok ? 'ok' : 'bad'}">${s.ok ? '✓' : '✗'} ${esc(s.label)}</span>`).join(' ')
        : '<span class="ep-muted">–</span>';
      return `<tr>
        <td><span class="ep-method" style="background:${METHOD_COLORS[r.method] || '#495057'}">${esc(r.method)}</span></td>
        <td><code>${esc(r.path)}</code></td>
        <td>${r.count}</td>
        <td class="${r.failed ? 'failed' : ''}">${r.failed} (${(r.failedRate * 100).toFixed(2)}%)</td>
        ${stats.map((s) => `<td>${r.dur ? ms(r.dur[s]) : '–'}</td>`).join('')}
        <td>${slo}</td>
      </tr>`;
    })
    .join('');

  return `
    <style>
      .ep-method { color:#fff; font-weight:700; font-size:.75em; padding:3px 8px; border-radius:4px; font-family:monospace; }
      .ep-slo { display:inline-block; font-size:.8em; padding:2px 6px; border-radius:4px; margin:1px 0; white-space:nowrap; }
      .ep-slo.ok { background:#d3f9d8; color:#2b8a3e; } .ep-slo.bad { background:#ffe3e3; color:#c92a2a; }
      .ep-muted { color:#adb5bd; }
    </style>
    <input type="radio" name="tabs" id="tabendpoints" checked="checked">
    <label for="tabendpoints"><i class="fas fa-route"></i> API Endpoints</label>
    <div class="tab">
      <h4><i class="fas fa-route"></i> Response times per endpoint (ms)</h4>
      <table class="pure-table pure-table-striped">
        <thead><tr>
          <th>Method</th><th>Path</th><th>Requests</th><th>Failed</th>
          ${stats.map((s) => `<th>${s.toUpperCase()}</th>`).join('')}<th>SLOs</th>
        </tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    <!-- ---- end tab ---- -->
  `;
}

function addEndpointsTab(html, rows) {
  return html
    .replace('id="tabone" checked="checked"', 'id="tabone"')
    .replace('<div class="tabs">', `<div class="tabs">${endpointsTab(rows)}`);
}

// ---------------------------------------------------------------------------
// Markdown: used as the GitHub Actions job summary (shown on the workflow run page)
// ---------------------------------------------------------------------------
function markdownSummary(testName, data, rows) {
  const v = (name, field) => (data.metrics[name] ? data.metrics[name].values[field] : undefined);
  const fmt = (n) => (n === undefined ? '–' : n.toFixed(2));
  const thresholds = [];
  for (const [name, metric] of Object.entries(data.metrics)) {
    for (const [expr, res] of Object.entries(metric.thresholds || {})) thresholds.push({ name, expr, ok: res.ok });
  }
  const failed = thresholds.filter((t) => !t.ok).length;

  const lines = [
    `## ${failed ? '❌' : '✅'} k6: ${testName}`,
    '',
    `Target: \`${__ENV.BASE_URL || 'http://localhost:3333'}\``,
    '',
    '| Requests | Failed requests | Journeys (iterations) | Checks passed | p95 response | Thresholds |',
    '|---|---|---|---|---|---|',
    `| ${v('http_reqs', 'count') || 0} | ${fmt((v('http_req_failed', 'rate') || 0) * 100)}% | ${v('iterations', 'count') || 0} | ` +
      `${fmt((v('checks', 'rate') || 0) * 100)}% | ${fmt(v('http_req_duration', 'p(95)'))} ms | ${thresholds.length - failed}/${thresholds.length} passed |`,
  ];

  if (rows) {
    lines.push('', '### API endpoints (ms)', '', '| Method | Path | Requests | Failed | Avg | p95 | Max | SLOs |', '|---|---|---|---|---|---|---|---|');
    for (const r of rows) {
      const slo = r.slos.map((x) => `${x.ok ? '✅' : '❌'} ${x.label}`).join('<br>') || '–';
      lines.push(`| ${r.method} | \`${r.path}\` | ${r.count} | ${r.failed} | ${r.dur ? fmt(r.dur.avg) : '–'} | ` +
        `${r.dur ? fmt(r.dur['p(95)']) : '–'} | ${r.dur ? fmt(r.dur.max) : '–'} | ${slo} |`);
    }
  }

  lines.push('', '### Thresholds', '', '| | Metric | Condition |', '|---|---|---|');
  for (const t of thresholds) lines.push(`| ${t.ok ? '✅' : '❌'} | \`${t.name}\` | \`${t.expr}\` |`);
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// handleSummary factory
//   testName  -> file names in reports/
//   endpoints -> optional ENDPOINTS map (lib/api.js); adds the "API Endpoints" tab.
//                Use together with withEndpointMetrics() in options.thresholds.
// ---------------------------------------------------------------------------
export function buildSummary(testName, endpoints) {
  return function handleSummary(data) {
    const dir = __ENV.REPORT_DIR || 'reports';
    const rows = endpoints ? endpointRows(data, endpoints) : null;
    const clean = endpoints ? stripTracking(data) : data;

    let html = htmlReport(clean, { title: `k6 - ${testName}` });
    if (rows) html = addEndpointsTab(html, rows);

    const files = {
      stdout: textSummary(clean, { indent: ' ', enableColors: !__ENV.NO_COLOR }),
      [`${dir}/${testName}.html`]: html,
      [`${dir}/${testName}.json`]: JSON.stringify(rows ? { endpoints: rows, ...clean } : clean, null, 2),
      [`${dir}/${testName}.junit.xml`]: jUnit(clean),
      [`${dir}/${testName}.md`]: markdownSummary(testName, clean, rows),
    };
    return files;
  };
}
