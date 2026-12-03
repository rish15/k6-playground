import { sleep } from 'k6';
import exec from 'k6/execution';
import { THINK_TIME_MIN, THINK_TIME_MAX } from '../config/env.js';

// Random pause between steps so virtual users behave more like humans.
export function think(min = THINK_TIME_MIN, max = THINK_TIME_MAX) {
  sleep(min + Math.random() * (max - min));
}

// Username unique across VUs and iterations (max 32 chars for QuickPizza).
export function uniqueUsername(prefix = 'k6') {
  const vu = exec.vu.idInTest;
  const iter = exec.vu.iterationInScenario;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${vu}_${iter}_${rand}`.slice(0, 32);
}

// Safe JSON parse: returns undefined instead of throwing, so a bad response
// fails a check instead of crashing the iteration.
export function json(res, selector) {
  try {
    return res.json(selector);
  } catch (_) {
    return undefined;
  }
}

export function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
