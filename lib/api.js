// Thin client for the QuickPizza REST API.
//
// Every endpoint is declared once in ENDPOINTS (method + path template). That list drives:
//   - the requests below
//   - the `name` tag on each request (= the path template, e.g. /api/pizza/{id}), so URLs with
//     different IDs are reported as ONE endpoint instead of hundreds of unique URLs
//   - the "API Endpoints" table in the HTML report (see lib/summary.js)
//
// To test your own API: replace ENDPOINTS and the functions below.
import http from 'k6/http';
import { BASE_URL } from '../config/env.js';

export const ENDPOINTS = {
  register:      { method: 'POST',   path: '/api/users' },
  login:         { method: 'POST',   path: '/api/users/token/login' },
  logout:        { method: 'POST',   path: '/api/users/token/logout' },
  doughs:        { method: 'GET',    path: '/api/doughs' },
  tools:         { method: 'GET',    path: '/api/tools' },
  recommend:     { method: 'POST',   path: '/api/pizza' },
  pizzaById:     { method: 'GET',    path: '/api/pizza/{id}' },
  rate:          { method: 'POST',   path: '/api/ratings' },
  listRatings:   { method: 'GET',    path: '/api/ratings' },
  getRating:     { method: 'GET',    path: '/api/ratings/{id}' },
  updateRating:  { method: 'PUT',    path: '/api/ratings/{id}' },
  deleteRating:  { method: 'DELETE', path: '/api/ratings/{id}' },
};

// Sends a request to one of ENDPOINTS.
//   pathParams fills {placeholders}: call(ENDPOINTS.pizzaById, { pathParams: { id: 4 } })
function call(endpoint, { token, body, pathParams = {} } = {}) {
  const path = endpoint.path.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent(pathParams[key]));
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Token ${token}`;

  return http.request(
    endpoint.method,
    `${BASE_URL}${path}`,
    body === undefined ? null : JSON.stringify(body),
    // k6 adds the `method` tag automatically; `name` groups all IDs under the template.
    { headers, tags: { name: endpoint.path } },
  );
}

export const registerUser = (username, password) => call(ENDPOINTS.register, { body: { username, password } });
export const login = (username, password) => call(ENDPOINTS.login, { body: { username, password } });
export const logout = (token) => call(ENDPOINTS.logout, { token });
export const getDoughs = (token) => call(ENDPOINTS.doughs, { token });
export const getTools = (token) => call(ENDPOINTS.tools, { token });
export const recommendPizza = (token, restrictions) => call(ENDPOINTS.recommend, { token, body: restrictions });
export const getPizza = (token, id) => call(ENDPOINTS.pizzaById, { token, pathParams: { id } });
export const ratePizza = (token, pizzaId, stars) => call(ENDPOINTS.rate, { token, body: { pizza_id: pizzaId, stars } });
export const listRatings = (token) => call(ENDPOINTS.listRatings, { token });
export const getRating = (token, id) => call(ENDPOINTS.getRating, { token, pathParams: { id } });
export const updateRating = (token, id, stars) => call(ENDPOINTS.updateRating, { token, pathParams: { id }, body: { stars } });
export const deleteRating = (token, id) => call(ENDPOINTS.deleteRating, { token, pathParams: { id } });
