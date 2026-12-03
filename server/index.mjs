import { randomBytes, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError, digest, openStore } from './store.mjs';
import { openBusinessStore } from './business.mjs';

const host = '127.0.0.1';
const port = Number(process.env.GEM_PORT ?? 8772);
const adminKey = process.env.GEM_ADMIN_KEY;
const adminSessionLength = 8 * 60 * 60;
const loginWindow = 5 * 60 * 1000;
const maxLoginFailures = 5;
const maxAdminSessions = 20;
const maxBodySize = 8 * 1024;

if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('GEM_PORT must be a valid port.');
if (!adminKey?.trim()) throw new Error('Set GEM_ADMIN_KEY to the key you want to use for the admin console.');

const configuredDatabase = process.env.GEM_DB_PATH ?? fileURLToPath(new URL('./data/arcade.sqlite', import.meta.url));
const databasePath = configuredDatabase === ':memory:' ? configuredDatabase : resolve(configuredDatabase);
const webDirectory = resolve(process.env.GEM_WEB_DIR ?? fileURLToPath(new URL('../dist', import.meta.url)));
const store = openStore(databasePath);
const business = openBusinessStore(databasePath, { db: store.database });
const databaseFile = databasePath === ':memory:' ? null : realpathSync(databasePath);
const validHosts = new Set([`${host}:${port}`, `localhost:${port}`]);
if (port === 80) {
  validHosts.add(host);
  validHosts.add('localhost');
}
const adminKeyHash = Buffer.from(digest(adminKey), 'hex');
const adminSessions = new Map();
let loginFailures = 0;
let loginResetAt = 0;

const adminDirectory = fileURLToPath(new URL('./admin', import.meta.url));
const adminBuildDirectory = resolve(adminDirectory, 'dist');
const contentTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.ico', 'image/x-icon'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
  ['.ttf', 'font/ttf'],
]);

function responseHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
  ].join('; '));
}

function json(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') throw new ApiError(415, 'JSON_REQUIRED', '请提供 JSON 格式的请求。');
  if (Number(request.headers['content-length']) > maxBodySize) {
    throw new ApiError(413, 'BODY_TOO_LARGE', '请求内容过长。');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodySize) throw new ApiError(413, 'BODY_TOO_LARGE', '请求内容过长。');
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new ApiError(400, 'BAD_REQUEST', 'JSON 请求格式有误。');
}

function playerToken(request) {
  return /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(request.headers.authorization ?? '')?.[1];
}

function adminSession(request) {
  const token = /(?:^|;\s*)gem_admin=([A-Za-z0-9_-]{43})(?:;|$)/.exec(request.headers.cookie ?? '')?.[1];
  return token && digest(token);
}

function requireAdmin(request) {
  const session = adminSession(request);
  if (session && adminSessions.get(session) > Date.now()) return;
  if (session) adminSessions.delete(session);
  throw new ApiError(401, 'ADMIN_REQUIRED', '请先登录管理后台。');
}

function setAdminCookie(response, token, seconds) {
  response.setHeader('Set-Cookie', `gem_admin=${token}; Path=/api/admin; Max-Age=${seconds}; HttpOnly; SameSite=Strict`);
}

function login(request, response, key) {
  const now = Date.now();
  if (now >= loginResetAt) loginFailures = 0;
  if (loginFailures >= maxLoginFailures) {
    response.setHeader('Retry-After', Math.ceil((loginResetAt - now) / 1000));
    throw new ApiError(429, 'RATE_LIMITED', '尝试次数过多，请稍后再试。');
  }
  if (typeof key !== 'string' || !timingSafeEqual(adminKeyHash, Buffer.from(digest(key), 'hex'))) {
    if (loginFailures === 0) loginResetAt = now + loginWindow;
    loginFailures += 1;
    throw new ApiError(401, 'ADMIN_KEY_INVALID', '管理密钥不正确。');
  }
  loginFailures = 0;
  const previous = adminSession(request);
  if (previous) adminSessions.delete(previous);
  for (const [session, expiresAt] of adminSessions) {
    if (expiresAt <= now) adminSessions.delete(session);
  }
  if (adminSessions.size >= maxAdminSessions) adminSessions.delete(adminSessions.keys().next().value);

  const token = randomBytes(32).toString('base64url');
  adminSessions.set(digest(token), now + adminSessionLength * 1000);
  setAdminCookie(response, token, adminSessionLength);
}

const api = new Map([
  ['/api/health', ['GET', (_request, response) => json(response, 200, { service: 'gem-arcade', status: 'ok' })]],
  ['/api/player/session', ['POST', async (request, response) => {
    await readJson(request);
    json(response, 201, store.createPlayer());
  }]],
  ['/api/player/progress', ['GET', (request, response) => {
    json(response, 200, store.playerProgress(playerToken(request)));
  }]],
  ['/api/player/rounds', ['POST', async (request, response) => {
    const body = await readJson(request);
    if (['escape', 'guardian', 'gold'].includes(body.gameId)) {
      throw new ApiError(409, 'SHARED_ROUND_REQUIRED', '此玩法已改为全服对局，请更新 App。');
    }
    json(response, 200, store.playRound(playerToken(request), body));
  }]],
  ['/api/player/refill', ['POST', async (request, response) => {
    await readJson(request);
    json(response, 200, store.refill(playerToken(request)));
  }]],
  ['/api/player/shared/current', ['GET', (request, response) => {
    const params = new URL(request.url, 'http://localhost').searchParams;
    json(response, 200, store.currentSharedRound(playerToken(request), params.get('gameId'), params.get('mode')));
  }]],
  ['/api/player/shared/enter', ['POST', async (request, response) => {
    const { roundId, ...entry } = await readJson(request);
    json(response, 200, store.enterSharedRound(playerToken(request), roundId, entry));
  }]],
  ['/api/player/shared/result', ['GET', (request, response) => {
    const params = new URL(request.url, 'http://localhost').searchParams;
    json(response, 200, store.sharedRoundResult(playerToken(request), params.get('roundId')));
  }]],
  ['/api/player/business', [new Map([
    ['GET', (request, response) => json(response, 200, business.playerState(playerToken(request)))],
    ['POST', async (request, response) => json(response, 200, business.playerAction(playerToken(request), await readJson(request)))],
  ])]],
  ['/api/admin/login', ['POST', async (request, response) => {
    const { key } = await readJson(request);
    login(request, response, key);
    json(response, 200, { authenticated: true });
  }]],
  ['/api/admin/logout', ['POST', async (request, response) => {
    await readJson(request);
    const session = adminSession(request);
    if (session) adminSessions.delete(session);
    setAdminCookie(response, '', 0);
    json(response, 200, { authenticated: false });
  }]],
  ['/api/admin/overview', ['GET', (request, response) => {
    requireAdmin(request);
    json(response, 200, store.adminOverview());
  }]],
  ['/api/admin/business', [new Map([
    ['GET', (request, response) => {
      requireAdmin(request);
      json(response, 200, business.adminState());
    }],
    ['POST', async (request, response) => {
      requireAdmin(request);
      const body = await readJson(request);
      requireAdmin(request);
      json(response, 200, business.adminAction(body));
    }],
  ])]],
  ['/api/admin/games', ['PATCH', async (request, response) => {
    requireAdmin(request);
    const { gameId, enabled } = await readJson(request);
    requireAdmin(request);
    json(response, 200, store.updateGame(gameId, enabled));
  }]],
]);

function requestPath(request) {
  const target = request.url;
  const requestedHost = request.headers.host?.toLowerCase();
  if (!validHosts.has(requestedHost) || !target?.startsWith('/') || target.startsWith('//')) {
    throw new ApiError(403, 'FORBIDDEN', '请从本机地址访问。');
  }
  const rawPath = target.split('?', 1)[0];
  if (rawPath.includes('\\') || /%(?:2f|5c)|(?:^|\/)(?:\.|%2e){1,2}(?=\/|$)/i.test(rawPath)) {
    throw new ApiError(400, 'BAD_PATH', '网页路径格式有误。');
  }
  const base = new URL(`http://${requestedHost}`).origin;
  const url = new URL(target, base);
  if (url.origin !== base) throw new ApiError(403, 'FORBIDDEN', '请从本机地址访问。');
  if (url.pathname.startsWith('/api/') && (
    (request.headers.origin !== undefined && request.headers.origin !== base)
    || request.headers['sec-fetch-site'] === 'cross-site'
  )) {
    throw new ApiError(403, 'ORIGIN_NOT_ALLOWED', '请从当前应用访问接口。');
  }
  return url.pathname;
}

function containedBy(directory, file) {
  const fromRoot = relative(directory, file);
  return fromRoot !== '' && fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot);
}

async function exportFile(directory, pathname, scope = '') {
  let intended;
  try {
    intended = decodeURIComponent(pathname);
  } catch {
    throw new ApiError(400, 'BAD_PATH', '网页路径格式有误。');
  }
  if (intended.includes('\\') || intended.includes('\0') || intended.split('/').some((part) => part.startsWith('.'))) {
    return null;
  }
  const root = await realpath(directory);
  const scopeRoot = resolve(root, scope);
  const candidate = resolve(root, `.${intended}`);
  if (!containedBy(scopeRoot, candidate) || !contentTypes.has(extname(candidate))) return null;
  const file = await realpath(candidate);
  if (!containedBy(scopeRoot, file)) return null;
  return file;
}

async function adminFile(pathname) {
  if (pathname !== '/admin/' && !pathname.startsWith('/admin/assets/')) return null;

  const adminSource = await realpath(adminDirectory);
  const buildOutput = await realpath(adminBuildDirectory);
  if (buildOutput !== resolve(adminSource, 'dist')) return null;

  if (pathname === '/admin/') return exportFile(buildOutput, '/index.html');
  return exportFile(buildOutput, pathname.slice('/admin'.length), 'assets');
}

async function serveAsset(request, response, pathname) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD');
    throw new ApiError(405, 'METHOD_NOT_ALLOWED', '此地址不支持该操作。');
  }
  if (pathname === '/admin') {
    response.writeHead(308, { Location: '/admin/' });
    response.end();
    return;
  }
  try {
    const file = pathname.startsWith('/admin/')
      ? await adminFile(pathname)
      : await exportFile(webDirectory, pathname === '/' ? '/index.html' : pathname);
    if (file && ![databaseFile, `${databaseFile}-shm`, `${databaseFile}-wal`].includes(file)) {
      const contentType = contentTypes.get(extname(file));
      if (contentType) {
        const body = await readFile(file);
        response.writeHead(200, { 'Content-Type': contentType, 'Content-Length': body.length, 'Cache-Control': 'no-cache' });
        response.end(body);
        return;
      }
    }
  } catch (error) {
    if (!['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) throw error;
  }
  throw new ApiError(404, 'NOT_FOUND', '页面或资源不存在。');
}

const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (request, response) => {
  responseHeaders(response);
  try {
    const pathname = requestPath(request);
    if (!pathname.startsWith('/api/')) {
      await serveAsset(request, response, pathname);
      return;
    }
    const route = api.get(pathname);
    if (!route) throw new ApiError(404, 'NOT_FOUND', '接口不存在。');
    const [method, action] = route;
    const handler = method instanceof Map ? method.get(request.method) : request.method === method ? action : null;
    if (!handler) {
      response.setHeader('Allow', method instanceof Map ? [...method.keys()].join(', ') : method);
      throw new ApiError(405, 'METHOD_NOT_ALLOWED', '此接口不支持该操作。');
    }
    await handler(request, response);
  } catch (error) {
    request.resume();
    if (error instanceof ApiError) {
      json(response, error.status, { error: error.message, code: error.code });
      return;
    }
    console.error(error);
    json(response, 500, { error: '服务暂时不可用。', code: 'SERVER_ERROR' });
  }
});

store.tickSharedRounds();
const roundClock = setInterval(() => {
  try {
    store.tickSharedRounds();
  } catch (error) {
    console.error('Shared round settlement failed:', error);
  }
}, 1000).unref();

server.listen(port, host, () => {
  console.log(`Gem Arcade App is running at http://localhost:${port}/`);
  console.log(`Admin console: http://localhost:${port}/admin/`);
});

function close() {
  clearInterval(roundClock);
  server.close(() => {
    business.close();
    store.close();
  });
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
