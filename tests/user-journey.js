// End-to-end user journey against the QuickPizza REST API.
//
// Each iteration = one brand-new customer going through the whole flow:
//
//   1. Register          POST /api/users
//   2. Login             POST /api/users/token/login        -> token, used by every later call
//   3. Browse catalog    GET  /api/doughs, GET /api/tools
//   4. Get a pizza       POST /api/pizza                    -> pizza id (data passed to next step)
//   5. View the pizza    GET  /api/pizza/{id}
//   6. Rate it           POST /api/ratings                  -> rating id (+ registers "delete rating" cleanup)
//   7. Change my mind    PUT  /api/ratings/{id}
//   8. Review ratings    GET  /api/ratings                  -> verify the updated rating is there
//   -- Cleanup (always runs, even if a step failed; see lib/cleanup.js) --
//      DELETE /api/ratings/{id}                             (undo step 6)
//      POST   /api/users/token/logout                       (undo step 2)
//
// Note: QuickPizza has no "delete user" endpoint, so test users stay. With your own API,
// register a "delete user" cleanup right after step 1.
//
// Run:
//   k6 run tests/user-journey.js                         (smoke: 1 user, 1 journey)
//   k6 run -e PROFILE=load tests/user-journey.js         (see config/profiles.js)
import { group, check, fail } from 'k6';
import { Trend, Counter, Rate } from 'k6/metrics';
import * as api from '../lib/api.js';
import { think, uniqueUsername, json, randomItem } from '../lib/utils.js';
import { scenarioFor } from '../config/profiles.js';
import { Cleanup } from '../lib/cleanup.js';
import { buildSummary, withEndpointMetrics, endpointMetric } from '../lib/summary.js';

const PROFILE = __ENV.PROFILE || 'smoke';

// ---- custom metrics (show up in the report next to the built-in ones) -------
const journeyDuration = new Trend('journey_duration', true); // whole flow, ms
const journeysCompleted = new Counter('journeys_completed');
const journeySuccess = new Rate('journey_success');           // % of journeys that got to the end
const pizzaCalories = new Trend('pizza_calories');            // business metric example

export const options = {
  scenarios: scenarioFor(PROFILE),

  // withEndpointMetrics() makes k6 collect numbers for EVERY endpoint in api.ENDPOINTS,
  // which fills the "API Endpoints" tab in the HTML report (method + path per row).
  thresholds: withEndpointMetrics(api.ENDPOINTS, {
    // Global SLOs
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    checks: ['rate>0.99'],

    // Per-endpoint SLOs. Shown in the "SLOs" column of the API Endpoints tab.
    // Same as writing 'http_req_duration{method:POST,name:/api/users/token/login}' by hand.
    [endpointMetric('http_req_duration', api.ENDPOINTS.login)]: ['p(95)<300'],
    [endpointMetric('http_req_duration', api.ENDPOINTS.recommend)]: ['p(95)<800'],

    // Per-step SLOs: k6 tags every request with its group automatically ("::" = nesting)
    'group_duration{group:::04 Get a pizza recommendation}': ['p(95)<1000'],

    // Journey-level SLOs from the custom metrics
    journey_success: ['rate>0.99'],
    journey_duration: ['p(95)<15000'],

    // Every cleanup action must succeed, otherwise test data was left behind.
    cleanup_success: ['rate==1'],
  }),

  // Extra columns in the summary
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)'],
};

// Restrictions sent to the recommendation endpoint; a random one per journey.
const PREFERENCES = [
  { maxCaloriesPerSlice: 1000, mustBeVegetarian: false, excludedIngredients: [], excludedTools: [], maxNumberOfToppings: 5, minNumberOfToppings: 2 },
  { maxCaloriesPerSlice: 800, mustBeVegetarian: true, excludedIngredients: ['Pepperoni'], excludedTools: [], maxNumberOfToppings: 4, minNumberOfToppings: 2 },
  { maxCaloriesPerSlice: 1200, mustBeVegetarian: false, excludedIngredients: [], excludedTools: ['Knife'], maxNumberOfToppings: 6, minNumberOfToppings: 3 },
];

export default function () {
  const start = Date.now();
  const username = uniqueUsername();
  const password = 'Sup3rSecret!';
  let token;
  let pizzaId;
  let ok = true;
  const cleanup = new Cleanup();

  // A failed step aborts the rest of THIS journey (later steps depend on it),
  // but the test keeps running other iterations. `finally` runs the cleanup either way.
  try {
    group('01 Register', () => {
      const res = api.registerUser(username, password);
      must(res, {
        'register: status 201': (r) => r.status === 201,
        'register: returns username': (r) => json(r, 'username') === username,
      });
    });
    think();

    group('02 Login', () => {
      const res = api.login(username, password);
      must(res, {
        'login: status 200': (r) => r.status === 200,
        'login: returns token': (r) => typeof json(r, 'token') === 'string',
      });
      token = json(res, 'token'); // correlation: reuse the token in every later request
      cleanup.add('logout', () => api.logout(token));
    });
    think();

    group('03 Browse catalog', () => {
      const doughs = api.getDoughs(token);
      const tools = api.getTools(token);
      must(doughs, { 'doughs: status 200': (r) => r.status === 200, 'doughs: not empty': (r) => json(r, 'doughs').length > 0 });
      must(tools, { 'tools: status 200': (r) => r.status === 200, 'tools: not empty': (r) => json(r, 'tools').length > 0 });
    });
    think();

    group('04 Get a pizza recommendation', () => {
      const prefs = randomItem(PREFERENCES);
      const res = api.recommendPizza(token, prefs);
      must(res, {
        'pizza: status 200': (r) => r.status === 200,
        'pizza: has id': (r) => Number.isInteger(json(r, 'pizza.id')),
        'pizza: respects calorie limit': (r) => json(r, 'calories') <= prefs.maxCaloriesPerSlice,
        'pizza: respects vegetarian': (r) => !prefs.mustBeVegetarian || json(r, 'vegetarian') === true,
      });
      pizzaId = json(res, 'pizza.id');
      pizzaCalories.add(json(res, 'calories'));
    });
    think();

    group('05 View pizza details', () => {
      const res = api.getPizza(token, pizzaId);
      must(res, {
        'pizza details: status 200': (r) => r.status === 200,
        'pizza details: same id': (r) => json(r, 'id') === pizzaId,
      });
    });
    think();

    let ratingId;
    const stars = 1 + Math.floor(Math.random() * 5);
    group('06 Rate pizza', () => {
      const res = api.ratePizza(token, pizzaId, stars);
      // Register the undo as soon as the resource exists, BEFORE further checks can fail.
      ratingId = json(res, 'id');
      if (ratingId !== undefined) {
        cleanup.add('delete rating', () => api.deleteRating(token, ratingId), { context: `id=${ratingId}` });
      }
      must(res, {
        'rate: status 201': (r) => r.status === 201,
        'rate: stars saved': (r) => json(r, 'stars') === stars,
      });
    });
    think();

    const newStars = (stars % 5) + 1; // always different from the original
    group('07 Update rating', () => {
      const res = api.updateRating(token, ratingId, newStars);
      must(res, {
        'update rating: status 200': (r) => r.status === 200,
        'update rating: stars changed': (r) => json(r, 'stars') === newStars,
      });
    });
    think();

    group('08 Review my ratings', () => {
      const res = api.listRatings(token);
      must(res, {
        'ratings: status 200': (r) => r.status === 200,
        'ratings: contains updated rating': (r) =>
          (json(r, 'ratings') || []).some((x) => x.id === ratingId && x.pizza_id === pizzaId && x.stars === newStars),
      });
    });
  } catch (e) {
    ok = false;
    console.warn(`[VU ${__VU}] journey aborted for ${username}: ${e.message}`);
  } finally {
    cleanup.run(); // delete rating, then logout (reverse order of creation)
  }

  journeySuccess.add(ok);
  if (ok) {
    journeysCompleted.add(1);
    journeyDuration.add(Date.now() - start);
  }
}

// check() + stop the journey if anything failed.
function must(res, checks) {
  if (!check(res, checks)) {
    fail(`${res.request.method} ${res.url} -> ${res.status} ${String(res.body).slice(0, 200)}`);
  }
}

export const handleSummary = buildSummary(`user-journey-${PROFILE}`, api.ENDPOINTS);
