// Cleanup stack: register an "undo" right after you create something, run them all at the end.
//
//   const cleanup = new Cleanup();
//   try {
//     const rating = api.ratePizza(...);
//     cleanup.add('delete rating', () => api.deleteRating(token, rating.id));
//     ...
//   } finally {
//     cleanup.run();   // runs even if a step above failed
//   }
//
// - Runs in reverse order (last created -> first deleted), like a stack. That matters when
//   resources depend on each other (delete the order before the customer).
// - One failing cleanup doesn't stop the others.
// - Every cleanup action is recorded in the `cleanup_success` metric. Add the threshold
//   `cleanup_success: ['rate==1']` and leftover test data fails the run instead of going unnoticed.
import { check, group } from 'k6';
import { Rate } from 'k6/metrics';

export const cleanupSuccess = new Rate('cleanup_success');

// Treat "already gone" as success: the goal is that the resource doesn't exist.
const DEFAULT_OK_STATUSES = [200, 202, 204, 404];

export class Cleanup {
  constructor(groupName = '99 Cleanup') {
    this.groupName = groupName;
    this.tasks = [];
  }

  // description: short and generic ("delete rating"). It's used as the check name, so don't
  //              put IDs in it, or the report gets one line per ID. Pass ids in `context` instead.
  // fn:          function that performs the cleanup and returns the k6 response.
  add(description, fn, { okStatuses = DEFAULT_OK_STATUSES, context = '' } = {}) {
    this.tasks.push({ description, fn, okStatuses, context });
  }

  get size() {
    return this.tasks.length;
  }

  run() {
    if (this.tasks.length === 0) return;
    group(this.groupName, () => {
      while (this.tasks.length > 0) {
        const { description, fn, okStatuses, context } = this.tasks.pop();
        let ok = false;
        let detail = '';
        try {
          const res = fn();
          ok = res === undefined || okStatuses.includes(res.status);
          if (!ok) detail = `${res.status} ${String(res.body).slice(0, 200)}`;
        } catch (e) {
          detail = e.message;
        }
        check(null, { [`cleanup: ${description}`]: () => ok });
        cleanupSuccess.add(ok);
        if (!ok) console.error(`[cleanup] "${description}" ${context} failed: ${detail}`);
      }
    });
  }
}
