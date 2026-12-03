// Central place for environment-driven settings.
// Override any of these on the command line, e.g.:
//   k6 run -e BASE_URL=https://quickpizza.grafana.com tests/user-journey.js
export const BASE_URL = __ENV.BASE_URL || 'http://localhost:3333';

// Pause between user actions ("think time"), in seconds.
export const THINK_TIME_MIN = Number(__ENV.THINK_MIN || 0.5);
export const THINK_TIME_MAX = Number(__ENV.THINK_MAX || 1.5);
