// Turns k6's end-of-test summary into report files.
// k6 calls handleSummary() once, after the test, with all metrics/checks/thresholds.
// Docs: https://grafana.com/docs/k6/latest/results-output/end-of-test/custom-summary/
//
// The two libraries are vendored in lib/vendor so reports work offline / behind a proxy.
//   - k6-reporter (MIT, benc-uk/k6-reporter 3.0.4) -> standalone HTML report
//   - k6-jslib-summary (AGPL-3.0, grafana v0.1.0)  -> console text + JUnit XML
import { htmlReport } from './vendor/k6-reporter.js';
import { textSummary } from './vendor/k6-summary/text.js';
import { jUnit } from './vendor/k6-summary/junit.js';

export function buildSummary(testName) {
  return function handleSummary(data) {
    const dir = __ENV.REPORT_DIR || 'reports';
    return {
      stdout: textSummary(data, { indent: ' ', enableColors: !__ENV.NO_COLOR }),
      [`${dir}/${testName}.html`]: htmlReport(data, { title: `k6 - ${testName}` }),
      [`${dir}/${testName}.json`]: JSON.stringify(data, null, 2),
      [`${dir}/${testName}.junit.xml`]: jUnit(data),
    };
  };
}
