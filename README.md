# k6 playground: REST API user-journey POC

A small proof of concept for load-testing REST APIs with [Grafana k6](https://grafana.com/docs/k6/latest/).
It targets **QuickPizza**, Grafana's official k6 demo app. QuickPizza replaced the older `test.k6.io` demo site, and its API has users, auth tokens, a catalog, recommendations and ratings, so it works well as a stand-in for a real product API.

## What's in here

```
config/
  env.js            BASE_URL, think time (override with -e)
  profiles.js       load profiles: smoke, load, stress, spike, constant-rate
lib/
  api.js            ENDPOINTS list (method + path) and one function per REST endpoint
  utils.js          think time, unique test users, safe JSON parsing
  cleanup.js        Cleanup stack: register an undo per created resource, run them at the end
  summary.js        handleSummary(): writes HTML (with an API Endpoints tab), JSON and JUnit reports
  vendor/           HTML reporter + text/JUnit summary libs, vendored so reports work offline
tests/
  01-basics.js      k6 basics in one commented file: lifecycle, checks, thresholds
  user-journey.js   full customer journey (8 steps + cleanup), with custom metrics and SLOs
  02-setup-teardown.js  shared test data created in setup(), deleted in teardown()
docs/
  sample-reports/   example reports from a real load run (open them in a browser)
.github/workflows/k6.yml   GitHub Actions: runs the journey in CI and uploads the reports
.gitlab-ci.yml             GitLab CI: the same, with local and external targets
```

## Quick start

1. **Install k6:** https://grafana.com/docs/k6/latest/set-up/install-k6/ (`brew install k6`, `choco install k6`, apt, or Docker).
2. **Pick a target:**
   - Local (recommended for load): `docker compose up -d`, which serves the API at `http://localhost:3333`.
   - Hosted demo: add `-e BASE_URL=https://quickpizza.grafana.com` to any command. It's shared, so keep to smoke or small loads.
3. **Run:**

```bash
k6 run tests/01-basics.js
```

```bash
k6 run tests/user-journey.js
```

```bash
k6 run -e PROFILE=load tests/user-journey.js
```

Or use `make basics`, `make journey PROFILE=load` or `make dashboard PROFILE=load`.

## The user journey

Each iteration is a **new customer** going through the whole flow. Data from one step feeds the next (this is called *correlation*):

| # | Step (k6 `group`) | Request | Verifies |
|---|---|---|---|
| 1 | Register | `POST /api/users` | 201, username echoed |
| 2 | Login | `POST /api/users/token/login` | 200, token returned → **used in every later call** |
| 3 | Browse catalog | `GET /api/doughs`, `GET /api/tools` | 200, non-empty |
| 4 | Get a pizza recommendation | `POST /api/pizza` | 200, respects calorie / vegetarian preferences → **pizza id** |
| 5 | View pizza details | `GET /api/pizza/{id}` | 200, same id |
| 6 | Rate pizza | `POST /api/ratings` | 201, stars saved → **rating id**, registers "delete rating" cleanup |
| 7 | Update rating | `PUT /api/ratings/{id}` | 200, stars changed |
| 8 | Review my ratings | `GET /api/ratings` | updated rating is in the list |
| 99 | Cleanup (always runs) | `DELETE /api/ratings/{id}`, `POST /api/users/token/logout` | 204 / 200 |

If a step fails, the rest of **that** journey is skipped, because later steps depend on it. The test keeps running and the failure is counted in `journey_success`. Cleanup still runs.

## Cleaning up test data

Two patterns, depending on who creates the data:

**Data created during a journey** (`tests/user-journey.js`, `lib/cleanup.js`): register an undo **right after** the resource is created, and run them all in `finally`:

```js
const cleanup = new Cleanup();
try {
  const id = json(api.ratePizza(token, pizzaId, 5), 'id');
  cleanup.add('delete rating', () => api.deleteRating(token, id), { context: `id=${id}` });
  // ...more steps that might fail...
} finally {
  cleanup.run(); // reverse order: last created, first deleted
}
```

- Cleanup runs even if a step failed.
- One failing cleanup doesn't stop the others, and its ID is logged.
- 404 counts as success, because the resource is gone either way.
- Every action is recorded in the `cleanup_success` metric. With the threshold `cleanup_success: ['rate==1']`, leftover data fails the run (exit code 99).
- Register the undo **before** checks that could fail; otherwise a failed check skips the registration and the resource leaks.

**Shared fixtures for all VUs** (`tests/02-setup-teardown.js`): create them in `setup()`, return their IDs, and delete them in `teardown(data)`.

- **VUs don't share memory.** IDs pushed to a global array in `default()` are *not* visible in `teardown()`. Only `setup()`'s return value is passed along.
- `teardown()` does **not** run if `setup()` throws, so `setup()` rolls back its own partial work.
- `teardown()` runs after a normal finish, after `abortOnFail`, and after a single Ctrl+C. It doesn't run if k6 is killed with a second Ctrl+C. Use `--no-teardown` to keep the data for debugging.
- If k6 is killed, nothing runs. As a safety net, give test data a recognisable prefix (e.g. `k6_`) so a separate script can sweep it.

QuickPizza has no "delete user" endpoint, so test users remain. With your own API, register a "delete user" cleanup right after registration.

## How many API calls happened?

k6 counts every request in the built-in `http_reqs` metric. That includes `setup()`, `teardown()` and cleanup calls, and failed requests (`http_req_failed` says how many of them failed).

- **Console:** `http_reqs` (total and per second) and `iterations` (completed journeys).
- **HTML report:** the *Total requests* card, plus the *Requests* column per endpoint in the **API Endpoints** tab.
- **JSON:** `jq '.metrics.http_reqs.values.count' reports/<test>.json`, or per endpoint `jq '.endpoints[] | {method, path, count}' reports/<test>.json`.

Sanity check: one journey makes 11 calls, so `http_reqs` ≈ `iterations × 11`.

## k6 concepts used (cheat sheet)

| Concept | What it is | Where |
|---|---|---|
| **VU** (virtual user) | A concurrent "user" running `default()` in a loop | everywhere |
| **Iteration** | One run of `default()`, here one full journey | `user-journey.js` |
| **Lifecycle** | init → `setup()` once → `default()` per VU → `teardown()` once | `01-basics.js` |
| **Checks** | Assertions that are counted rather than stopping the test, reported as a pass rate | both tests |
| **Thresholds** | Pass/fail SLOs. If any breaches, k6 exits with code **99** and CI fails | both tests |
| **Groups** | Name steps of a journey; k6 reports `group_duration` per step | `user-journey.js` |
| **Tags** (`name`, `method`) | `name` = path template, so `/api/pizza/1`, `/api/pizza/2`, ... are merged into one endpoint `GET /api/pizza/{id}`. Enables per-endpoint thresholds and the endpoints table | `lib/api.js` |
| **Scenarios / executors** | How load is shaped (fixed VUs, ramping, fixed arrival rate) | `config/profiles.js` |
| **Custom metrics** | `Trend`, `Counter`, `Rate`, `Gauge` for business-level numbers | `journey_*`, `pizza_calories` |
| **Think time** | `sleep()` between steps so VUs behave like people | `lib/utils.js` |
| **handleSummary** | Hook that turns end-of-test data into files | `lib/summary.js` |

Thresholds defined in `user-journey.js`:

```js
http_req_failed: ['rate<0.01'],                                   // <1% errors
http_req_duration: ['p(95)<500'],                                 // all requests
[endpointMetric('http_req_duration', ENDPOINTS.login)]: ['p(95)<300'], // one endpoint
// = 'http_req_duration{method:POST,name:/api/users/token/login}'
'group_duration{group:::04 Get a pizza recommendation}': ['p(95)<1000'], // one journey step
journey_success: ['rate>0.99'],                                   // whole journeys
```

## Reports

Every run writes these to `reports/`:

| File | What |
|---|---|
| `<test>.html` | Standalone HTML report. Tabs: **API Endpoints** (see below), detailed metrics, run details, checks and groups |
| `<test>.json` | Raw summary data plus an `endpoints` array (for your own tooling or comparing runs) |
| `<test>.junit.xml` | Thresholds as JUnit test cases (CI test tabs: GitHub, Jenkins, GitLab) |
| `<test>.md` | Markdown summary (used as the GitHub Actions job summary) |
| console | Text summary with checks per group |

### API Endpoints tab

The first tab of the HTML report lists **every endpoint as method + path**: request count, failures, response time percentiles, and the result of any per-endpoint SLO.

![API Endpoints tab](docs/images/html-report-endpoints.png)

How it works (`lib/summary.js`): k6 only includes per-tag numbers in the summary when a threshold exists for that tag. So `withEndpointMetrics(ENDPOINTS, thresholds)` adds always-passing "tracking" thresholds for each endpoint in `lib/api.js`. `handleSummary` reads the numbers into the table, then removes the tracking thresholds so the console, JUnit and other tabs only show your real SLOs.

To change what's shown:
- **Endpoints and paths:** edit `ENDPOINTS` in `lib/api.js`. Path placeholders such as `{id}` keep IDs grouped into one row.
- **Columns:** edit `stats` in `endpointsTab()` in `lib/summary.js` (also adjust `summaryTrendStats` in the test's options, because that controls which percentiles k6 calculates).
- **Look:** the `<style>` block in `endpointsTab()`.

### Web dashboard

k6 also has a **built-in web dashboard** that shows graphs over time:

```bash
K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=reports/dashboard.html k6 run -e PROFILE=load tests/user-journey.js
```

While the test runs, open http://localhost:5665 for live graphs. When it finishes, the dashboard is saved as a single HTML file.

Examples from a real load run (10 VUs, ~2 min: **124 journeys, 1,240 requests, 0 failures, all thresholds passed**):

- [`docs/sample-reports/user-journey-load.html`](docs/sample-reports/user-journey-load.html)
- [`docs/sample-reports/user-journey-load-dashboard.html`](docs/sample-reports/user-journey-load-dashboard.html)

![Web dashboard](docs/images/web-dashboard.png)

Other outputs to look at next: `--out json=...`, `--out csv=...`, Prometheus remote write / InfluxDB + Grafana, or Grafana Cloud k6 (`k6 cloud run`).

## CI

`.github/workflows/k6.yml` runs the journey against two kinds of target, as parallel jobs:

```
local:     GitHub runner ──> QuickPizza service container on the same runner (localhost:3333)
external:  GitHub runner ──internet──> https://<your API> ──> your server
```

| | `local` | `external` |
|---|---|---|
| Use for | Pull requests: isolated, free, affects nothing shared | A deployed environment (staging / pre-prod) |
| API comes from | `services:` container in the job | URL from config (below) |
| Runs on | every push / PR, or by hand | every push / PR, or by hand |

**Pointing at your API** (first one set wins):
1. The `base_url` input under **Actions → k6 performance tests → Run workflow**.
2. The repository **variable** `K6_BASE_URL` (Settings → Secrets and variables → Actions → *Variables*).
3. The default: the public demo `https://quickpizza.grafana.com`. Only `smoke` is allowed against it, because it's shared.

The script reads the URL through `-e BASE_URL=...`, so the test code doesn't change between environments.

**Credentials:** store them as repository **secrets** (e.g. `K6_API_TOKEN`), map them to environment variables in the workflow (`API_TOKEN: ${{ secrets.K6_API_TOKEN }}`), and read `__ENV.API_TOKEN` in the script. Never commit them.

**Network:** GitHub-hosted runners are on the public internet. If the API is internal (VPN, private network), use a self-hosted runner inside that network, or allow-list the runners.

**What you get per job:**
- A pass/fail result. A breached threshold → k6 exit code 99 → the job fails, which can block a merge.
- A results table on the run page (job summary), generated from `reports/<test>.md`.
- `reports/` (HTML report, web dashboard, JSON, JUnit) as a downloadable artifact.

Load tests in CI: run `load`/`stress` by hand (or on a schedule) against `local` or your own staging, not on every push.

### GitLab CI

`.gitlab-ci.yml` does the same with two jobs, `k6:local` (QuickPizza as a CI `services:` container) and `k6:external`.

- **URL / credentials:** Settings → CI/CD → Variables: `K6_BASE_URL`, plus `K6_API_TOKEN` marked *Masked*. Project variables override the defaults in the file.
- **Load level:** set `PROFILE` when you click **Run pipeline**, or in a **pipeline schedule** (e.g. nightly `PROFILE=load`).
- **Runners:** GitLab-hosted runners use compute minutes. For an internal API or heavy load, register a runner on your own machine and uncomment `tags:`. Jobs on your own runners use no compute minutes.
- **Merge requests:** the JUnit report shows threshold results in the MR's test results; `reports/` is kept as job artifacts for 30 days.
- Runs in the official `grafana/k6` image. The job script was tested in that image locally; the pipeline itself hasn't run on GitLab yet.

## Adapting this to your own API

1. Replace `ENDPOINTS` and the functions in `lib/api.js` with your API. The report's endpoints table follows automatically.
2. Write the journey as `group`s in a new `tests/*.js`, and pass IDs and tokens from step to step.
3. Set thresholds from your real SLOs.
4. Run it as a smoke test first, then `load`, then `stress`.
5. For test data (many accounts, product IDs), use a `SharedArray` loaded from CSV/JSON instead of registering users inside the test.
