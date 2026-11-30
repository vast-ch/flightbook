// A stand-in for Keycloak, just big enough for flightbook-api's KeycloakService
// and KeycloakStrategy: password/refresh token grants, logout, JWKS, and the
// admin user endpoints. Tokens are real RS256 JWTs signed with a key generated
// at start-up, so the API verifies them exactly as it would Keycloak's.
// Users live in memory: a restart (stack/up.sh) starts empty and seed.mjs
// creates the seeded ones through the admin API.
//
// Usage: node fake-keycloak.mjs <port>
import { createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';

const port = Number(process.argv[2]);
if (!port) throw new Error('usage: node fake-keycloak.mjs <port>');

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const kid = 'e2e';
const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };

/** id → { id, email, firstName, lastName, password, enabled, attributes } */
const users = new Map();
/** refresh token → user id */
const refreshTokens = new Map();

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function sign(payload) {
  const body = `${b64({ alg: 'RS256', typ: 'JWT', kid })}.${b64(payload)}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey, 'base64url')}`;
}

function tokensFor(user) {
  const now = Math.floor(Date.now() / 1000);
  const refresh = randomBytes(48).toString('base64url'); // > 36 chars: the API tells it apart from a legacy token
  refreshTokens.set(refresh, user.id);
  return {
    access_token: sign({
      sub: user.id, email: user.email, preferred_username: user.email,
      given_name: user.firstName, family_name: user.lastName,
      iss: `http://localhost:${port}/realms/flightbook`, iat: now, exp: now + 3600,
    }),
    refresh_token: refresh,
    expires_in: 3600,
    refresh_expires_in: 1800,
    token_type: 'Bearer',
  };
}

const byEmail = (email) => [...users.values()].find((u) => u.email.toLowerCase() === String(email).toLowerCase());
const publicUser = ({ password, ...u }) => ({ ...u, username: u.email, emailVerified: true });

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  return (req.headers['content-type'] ?? '').includes('json') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw));
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://localhost:${port}`);
    const path = url.pathname;
    console.log(req.method, path);
    try {
      // Admin token (KeycloakService.getAdminToken).
      if (req.method === 'POST' && path === '/realms/master/protocol/openid-connect/token') {
        return send(res, 200, { access_token: 'fake-admin-token', expires_in: 60, token_type: 'Bearer' });
      }

      let m = path.match(/^\/realms\/[^/]+\/protocol\/openid-connect\/(token|logout|certs|userinfo)$/);
      if (m) {
        const [, op] = m;
        if (op === 'certs') return send(res, 200, { keys: [jwk] });
        if (op === 'userinfo') {
          const sub = JSON.parse(Buffer.from((req.headers.authorization ?? '').split('.')[1] ?? '', 'base64url').toString() || '{}').sub;
          const user = users.get(sub);
          return user ? send(res, 200, { sub, email: user.email }) : send(res, 401, { error: 'invalid_token' });
        }
        const body = await readBody(req);
        if (op === 'logout') {
          refreshTokens.delete(body.refresh_token);
          return send(res, 204);
        }
        if (body.grant_type === 'password') {
          const user = byEmail(body.username);
          if (!user || !user.enabled || user.password !== body.password) {
            return send(res, 401, { error: 'invalid_grant', error_description: 'Invalid user credentials' });
          }
          return send(res, 200, tokensFor(user));
        }
        if (body.grant_type === 'refresh_token') {
          const user = users.get(refreshTokens.get(body.refresh_token));
          if (!user) return send(res, 400, { error: 'invalid_grant' });
          refreshTokens.delete(body.refresh_token);
          return send(res, 200, tokensFor(user));
        }
        return send(res, 400, { error: 'unsupported_grant_type' });
      }

      if (path.startsWith('/admin/') && !req.headers.authorization) return send(res, 401, { error: 'unauthorized' });

      if (path.match(/^\/admin\/realms\/[^/]+\/users$/)) {
        if (req.method === 'GET') {
          const email = url.searchParams.get('email');
          return send(res, 200, [...users.values()].filter((u) => !email || u.email.toLowerCase() === email.toLowerCase()).map(publicUser));
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (byEmail(body.email)) return send(res, 409, { errorMessage: 'User exists with same email' });
          const id = randomUUID();
          users.set(id, {
            id, email: body.email.toLowerCase(), firstName: body.firstName, lastName: body.lastName,
            enabled: body.enabled !== false, attributes: body.attributes ?? {},
            password: body.credentials?.find((c) => c.type === 'password')?.value,
          });
          return send(res, 201, undefined, { location: `http://localhost:${port}${path}/${id}` });
        }
      }

      m = path.match(/^\/admin\/realms\/[^/]+\/users\/([^/]+)(\/reset-password)?$/);
      if (m) {
        const user = users.get(m[1]);
        if (!user) return send(res, 404, { error: 'User not found' });
        if (req.method === 'GET') return send(res, 200, publicUser(user));
        if (req.method === 'DELETE' && !m[2]) {
          users.delete(user.id);
          for (const [t, id] of refreshTokens) if (id === user.id) refreshTokens.delete(t);
          return send(res, 204);
        }
        if (req.method === 'PUT') {
          const body = await readBody(req);
          if (m[2]) user.password = body.value;
          else Object.assign(user, { email: body.email ?? user.email, firstName: body.firstName ?? user.firstName, lastName: body.lastName ?? user.lastName });
          return send(res, 204);
        }
      }

      send(res, 404, { error: `fake keycloak: no route for ${req.method} ${path}` });
    } catch (e) {
      console.error(e);
      send(res, 500, { error: String(e) });
    }
  })
  .listen(port, () => console.log(`fake keycloak on :${port}`));
