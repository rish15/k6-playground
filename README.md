# k6 playground: REST API user-journey POC

A small proof of concept for load-testing REST APIs with [Grafana k6](https://grafana.com/docs/k6/latest/).
It targets **QuickPizza**, Grafana's official k6 demo app. QuickPizza replaced the older `test.k6.io` demo site, and its API has users, auth tokens, a catalog, recommendations and ratings, so it works well as a stand-in for a real product API.

## What's in here

```
config/
  env.js            BASE_URL, think time (override with -e)
  profiles.js       load profiles: smoke, load, stress, spike, constant-rate
lib/
  api.js            one function per REST endpoint (URLs, headers, request names in one place)
  utils.js          think time, unique test users, safe JSON parsing
  summary.js        handleSummary(): writes HTML, JSON and JUnit reports
  vendor/           HTML reporter + text/JUnit summary libs, vendored so reports work offline
tests/
  01-basics.js      k6 basics in one commented file: lifecycle, checks, thresholds
  user-journey.js   full customer journey, 9 steps, with custom metrics and SLOs
docs/
  sample-reports/   example reports from a real load run (open them in a browser)
.github/workflows/k6.yml   runs the journey in CI and uploads the reports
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
| 6 | Rate pizza | `POST /api/ratings` | 201, stars saved |
| 7 | Review my ratings | `GET /api/ratings` | new rating is in the list |
| 8 | Clean up | `DELETE /api/ratings` | 204 |
| 9 | Logout | `POST /api/users/token/logout` | 200 |

If a step fails, the rest of **that** journey is skipped, because later steps depend on it. The test keeps running and the failure is counted in `journey_success`.

## k6 concepts used (cheat sheet)

| Concept | What it is | Where |
|---|---|---|
| **VU** (virtual user) | A concurrent "user" running `default()` in a loop | everywhere |
| **Iteration** | One run of `default()`, here one full journey | `user-journey.js` |
| **Lifecycle** | init → `setup()` once → `default()` per VU → `teardown()` once | `01-basics.js` |
| **Checks** | Assertions that are counted rather than stopping the test, reported as a pass rate | both tests |
| **Thresholds** | Pass/fail SLOs. If any breaches, k6 exits with code **99** and CI fails | both tests |
| **Groups** | Name steps of a journey; k6 reports `group_duration` per step | `user-journey.js` |
| **Tags** (`name`) | Merge `/api/pizza/1`, `/api/pizza/2`, ... into one endpoint in reports, and allow per-endpoint thresholds | `lib/api.js` |
| **Scenarios / executors** | How load is shaped (fixed VUs, ramping, fixed arrival rate) | `config/profiles.js` |
| **Custom metrics** | `Trend`, `Counter`, `Rate`, `Gauge` for business-level numbers | `journey_*`, `pizza_calories` |
| **Think time** | `sleep()` between steps so VUs behave like people | `lib/utils.js` |
| **handleSummary** | Hook that turns end-of-test data into files | `lib/summary.js` |

Thresholds defined in `user-journey.js`:

```js
http_req_failed: ['rate<0.01'],                                   // <1% errors
http_req_duration: ['p(95)<500'],                                 // all requests
'http_req_duration{name:POST /api/users/token/login}': ['p(95)<300'], // one endpoint
'group_duration{group:::04 Get a pizza recommendation}': ['p(95)<1000'], // one journey step
journey_success: ['rate>0.99'],                                   // whole journeys
```

## Reports

Every run writes these to `reports/`:

| File | What |
|---|---|
| `<test>.html` | Standalone HTML report: totals, per-metric percentiles with threshold colouring, checks and groups tabs |
| `<test>.json` | Raw summary data (for your own tooling or comparing runs) |
| `<test>.junit.xml` | Thresholds as JUnit test cases (CI test tabs: GitHub, Jenkins, GitLab) |
| console | Text summary with checks per group |

k6 also has a **built-in web dashboard** that shows graphs over time:

```bash
K6_WEB_DASHBOARD=true K6_WEB_DASHBOARD_EXPORT=reports/dashboard.html k6 run -e PROFILE=load tests/user-journey.js
```

While the test runs, open http://localhost:5665 for live graphs. When it finishes, the dashboard is saved as a single HTML file.

Examples from a real load run (10 VUs, ~2 min: **123 journeys, 1,230 requests, 0 failures, all thresholds passed**):

- [`docs/sample-reports/user-journey-load.html`](docs/sample-reports/user-journey-load.html)
- [`docs/sample-reports/user-journey-load-dashboard.html`](docs/sample-reports/user-journey-load-dashboard.html)

![HTML report](docs/images/html-report.png)
![Web dashboard](docs/images/web-dashboard.png)

Other outputs to look at next: `--out json=...`, `--out csv=...`, Prometheus remote write / InfluxDB + Grafana, or Grafana Cloud k6 (`k6 cloud run`).

## CI

`.github/workflows/k6.yml` starts QuickPizza as a service container, runs the journey (smoke by default; choose another profile through **Run workflow**), and uploads `reports/` as a build artifact. A breached threshold fails the job.

## Adapting this to your own API

1. Replace `lib/api.js` with your endpoints. Keep one function per endpoint and a stable `name` tag.
2. Write the journey as `group`s in a new `tests/*.js`, and pass IDs and tokens from step to step.
3. Set thresholds from your real SLOs.
4. Run it as a smoke test first, then `load`, then `stress`.
5. For test data (many accounts, product IDs), use a `SharedArray` loaded from CSV/JSON instead of registering users inside the test.
