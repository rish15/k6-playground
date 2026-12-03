// Load profiles. Pick one with: k6 run -e PROFILE=load tests/user-journey.js
// Each profile is a k6 "scenario" definition.
// Docs: https://grafana.com/docs/k6/latest/using-k6/scenarios/
export const profiles = {
  // 1 user, 1 pass through the journey: "does the script and the API work at all?"
  smoke: {
    executor: 'shared-iterations',
    vus: 1,
    iterations: 1,
    maxDuration: '1m',
  },

  // Typical expected traffic: ramp up, hold, ramp down.
  load: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '30s', target: 10 },
      { duration: '1m', target: 10 },
      { duration: '20s', target: 0 },
    ],
    gracefulRampDown: '10s',
  },

  // Push beyond normal traffic to find where it starts degrading.
  stress: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '30s', target: 20 },
      { duration: '1m', target: 50 },
      { duration: '30s', target: 0 },
    ],
  },

  // Sudden burst of traffic.
  spike: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '10s', target: 5 },
      { duration: '5s', target: 60 },
      { duration: '30s', target: 60 },
      { duration: '10s', target: 0 },
    ],
  },

  // Fixed request *rate* (journeys started per second), independent of response time.
  'constant-rate': {
    executor: 'constant-arrival-rate',
    rate: 5,
    timeUnit: '1s',
    duration: '1m',
    preAllocatedVUs: 10,
    maxVUs: 50,
  },
};

export function scenarioFor(name) {
  const profile = profiles[name];
  if (!profile) {
    throw new Error(`Unknown PROFILE "${name}". Use one of: ${Object.keys(profiles).join(', ')}`);
  }
  return { [name]: profile };
}
