// Thin client for the QuickPizza REST API.
// Keeping requests here (not in the test files) means every journey reuses the
// same URLs, headers and request names, so the report groups them consistently.
import http from 'k6/http';
import { BASE_URL } from '../config/env.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function authHeaders(token) {
  return { ...JSON_HEADERS, Authorization: `Token ${token}` };
}

// `name` tags the request so URLs with IDs (e.g. /api/pizza/42) are reported as one
// endpoint instead of hundreds of unique URLs.
function params(name, headers = JSON_HEADERS, extra = {}) {
  return { headers, tags: { name, ...extra } };
}

export function registerUser(username, password) {
  return http.post(
    `${BASE_URL}/api/users`,
    JSON.stringify({ username, password }),
    params('POST /api/users'),
  );
}

export function login(username, password) {
  return http.post(
    `${BASE_URL}/api/users/token/login`,
    JSON.stringify({ username, password }),
    params('POST /api/users/token/login'),
  );
}

export function logout(token) {
  return http.post(`${BASE_URL}/api/users/token/logout`, null, params('POST /api/users/token/logout', authHeaders(token)));
}

export function getDoughs(token) {
  return http.get(`${BASE_URL}/api/doughs`, params('GET /api/doughs', authHeaders(token)));
}

export function getTools(token) {
  return http.get(`${BASE_URL}/api/tools`, params('GET /api/tools', authHeaders(token)));
}

export function recommendPizza(token, restrictions) {
  return http.post(
    `${BASE_URL}/api/pizza`,
    JSON.stringify(restrictions),
    params('POST /api/pizza', authHeaders(token)),
  );
}

export function getPizza(token, id) {
  return http.get(`${BASE_URL}/api/pizza/${id}`, params('GET /api/pizza/{id}', authHeaders(token)));
}

export function ratePizza(token, pizzaId, stars) {
  return http.post(
    `${BASE_URL}/api/ratings`,
    JSON.stringify({ pizza_id: pizzaId, stars }),
    params('POST /api/ratings', authHeaders(token)),
  );
}

export function listRatings(token) {
  return http.get(`${BASE_URL}/api/ratings`, params('GET /api/ratings', authHeaders(token)));
}

export function deleteAllRatings(token) {
  return http.del(`${BASE_URL}/api/ratings`, null, params('DELETE /api/ratings', authHeaders(token)));
}
