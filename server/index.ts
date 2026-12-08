import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { SCENARIOS } from '../src/shared/scenarios.ts';
import { link, liveState, setManual, startScenario, stopScenario } from './chaos.ts';
import { earnings, resetSession, session, summaries, truth, type OrderStatus, type SessionData, staleSessions } from './data.ts';
import { orderMap } from './map.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.env.PORT ?? 8080);
const MAX_BODY = 6 * 1024 * 1024;

interface Reply {
  status: number;
  body?: unknown;
  /** non-JSON payload (images) */
  raw?: Buffer;
  contentType?: string;
  headers?: Record<string, string>;
}

interface Ctx {
  req: IncomingMessage;
  url: URL;
  sid: string;
  data: SessionData;
  body: Buffer;
  json<T>(): T;
}

// ------------------------------------------------------------------ API routes

type Handler = (ctx: Ctx, params: string[]) => Reply | Promise<Reply>;
const routes: Array<{ method: string; path: RegExp; handler: Handler; write?: boolean }> = [];
const route = (method: string, path: RegExp, handler: Handler) =>
  routes.push({ method, path, handler, write: method !== 'GET' });

route('GET', /^\/pulse\/ping$/, () => ({ status: 200, body: { t: Date.now() } }));

route('GET', /^\/api\/orders$/, ({ data }) => ({ status: 200, body: summaries(data) }));

route('GET', /^\/api\/orders\/([\w-]+)$/, ({ data }, [id]) => {
  const o = data.orders.get(id);
  return o ? { status: 200, body: o } : { status: 404, body: { error: 'order not found' } };
});

route('GET', /^\/api\/orders\/([\w-]+)\/map$/, ({ data, url }, [id]) => {
  if (!data.orders.has(id)) return { status: 404, body: { error: 'order not found' } };
  const q = url.searchParams.get('q') === 'lite' ? 'lite' : 'hd';
  return { status: 200, raw: Buffer.from(orderMap(id, q)), contentType: 'image/svg+xml' };
});

route('POST', /^\/api\/orders\/([\w-]+)\/status$/, (ctx, [id]) => {
  const o = ctx.data.orders.get(id);
  if (!o) return { status: 404, body: { error: 'order not found' } };
  const b = ctx.json<{ status: OrderStatus; actionId?: string }>();
  if (b.status !== 'picked' && b.status !== 'delivered') return { status: 400, body: { error: 'bad status' } };
  noteAction(ctx.data, b.actionId);
  o.status = b.status;
  o.history.push({ at: clock(), text: b.status === 'picked' ? 'Picked up from restaurant' : 'Delivered' });
  return { status: 200, body: { id, status: o.status } };
});

route('POST', /^\/api\/orders\/([\w-]+)\/proof$/, (ctx, [id]) => {
  if (!ctx.data.orders.has(id)) return { status: 404, body: { error: 'order not found' } };
  const actionId = ctx.url.searchParams.get('actionId') ?? '';
  noteAction(ctx.data, actionId);
  ctx.data.proofs.push({ orderId: id, bytes: ctx.body.length, type: String(ctx.req.headers['content-type'] ?? ''), actionId });
  return { status: 201, body: { ok: true, bytes: ctx.body.length } };
});

route('POST', /^\/api\/payments$/, (ctx) => {
  const b = ctx.json<{ orderId: string; amount: number; method: 'upi' | 'cash'; actionId?: string }>();
  if (!ctx.data.orders.has(b.orderId)) return { status: 404, body: { error: 'order not found' } };
  if (b.method !== 'upi' && b.method !== 'cash') return { status: 400, body: { error: 'bad method' } };
  noteAction(ctx.data, b.actionId);
  const p = { id: `PAY-${ctx.data.payments.length + 1}`, orderId: b.orderId, amount: Number(b.amount) || 0, method: b.method, actionId: b.actionId ?? '', at: Date.now() };
  ctx.data.payments.push(p);
  return { status: 201, body: p };
});

route('POST', /^\/api\/events$/, (ctx) => {
  const b = ctx.json<{ events?: unknown[]; actionId?: string }>();
  noteAction(ctx.data, b.actionId);
  ctx.data.events += Array.isArray(b.events) ? b.events.length : 1;
  return { status: 202, body: { ok: true } };
});

route('GET', /^\/api\/summary$/, ({ data }) => ({ status: 200, body: earnings(data) }));

function noteAction(d: SessionData, actionId: string | undefined): void {
  if (!actionId) return;
  d.received.set(actionId, (d.received.get(actionId) ?? 0) + 1);
}

function clock(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ------------------------------------------------------------------ lab routes (never shaped)

async function lab(req: IncomingMessage, url: URL, body: Buffer): Promise<Reply | null> {
  const json = <T>() => (body.length ? (JSON.parse(body.toString('utf8')) as T) : ({} as T));
  const p = url.pathname;
  if (p === '/lab/scenarios' && req.method === 'GET') return { status: 200, body: SCENARIOS };
  if (p === '/lab/start' && req.method === 'POST') {
    const b = json<{ sessions: string[]; scenario: string; delayMs?: number }>();
    const startAt = startScenario(b.sessions ?? [], b.scenario, b.delayMs ?? 1500);
    return startAt === null ? { status: 404, body: { error: 'unknown scenario' } } : { status: 200, body: { startAt, now: Date.now() } };
  }
  if (p === '/lab/stop' && req.method === 'POST') {
    stopScenario(json<{ sessions: string[] }>().sessions ?? []);
    return { status: 200, body: { ok: true } };
  }
  if (p === '/lab/manual' && req.method === 'POST') {
    const b = json<{ session: string; state: { rtt: number; kbps: number; loss: number; jitter?: number; down: boolean } | null }>();
    const st = b.state;
    if (typeof b.session !== 'string' || !/^[\w-]{1,64}$/.test(b.session)) return { status: 400, body: { error: 'session must be 1-64 letters, digits, - or _' } };
    if (st) {
      const bad = (v: unknown, lo: number, hi: number) => typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi;
      if (bad(st.rtt, 1, 10_000)) return { status: 400, body: { error: 'rtt must be a number from 1 to 10000 ms' } };
      if (bad(st.kbps, 0, 1_000_000)) return { status: 400, body: { error: 'kbps must be a number from 0 to 1000000' } };
      if (bad(st.loss, 0, 1)) return { status: 400, body: { error: 'loss must be a number from 0 to 1' } };
      if (st.jitter !== undefined && bad(st.jitter, 0, 10_000)) return { status: 400, body: { error: 'jitter must be a number from 0 to 10000 ms' } };
    }
    setManual(b.session, st ? { jitter: 0, ...st, down: !!st.down } : null);
    return { status: 200, body: { ok: true } };
  }
  if (p === '/lab/reset' && req.method === 'POST') {
    const ids = json<{ sessions: string[] }>().sessions ?? [];
    stopScenario(ids);
    ids.forEach(resetSession);
    return { status: 200, body: { ok: true } };
  }
  if (p === '/lab/state' && req.method === 'GET') return { status: 200, body: { ...liveState(sid(req, url)), now: Date.now() } };
  if (p === '/lab/truth' && req.method === 'GET') return { status: 200, body: truth(session(sid(req, url))) };
  return null;
}

// ------------------------------------------------------------------ static files

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
  '.map': 'application/json',
  '.md': 'text/markdown; charset=utf-8',
};

const PAGES: Record<string, string> = {
  '/': 'public/index.html',
  '/app': 'public/app.html',
  '/compare': 'public/compare.html',
  '/results': 'public/results.html',
  '/record': 'public/record.html',
};

async function serveStatic(url: URL, res: ServerResponse): Promise<boolean> {
  // The Results page loads its data as a script so it can render before its first paint (no loading flash).
  if (url.pathname === '/bench-results/latest.js') {
    let json = 'null';
    try {
      json = JSON.stringify(JSON.parse(await readFile(join(ROOT, 'bench/results/latest.json'), 'utf8')));
    } catch {
      json = 'null';
    }
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(`window.__BENCH__ = ${json};\n`);
    return true;
  }
  let rel: string | undefined = PAGES[url.pathname];
  if (!rel && url.pathname === '/sw.js') rel = 'dist/sw.js';
  if (!rel && url.pathname.startsWith('/dist/')) rel = url.pathname.slice(1);
  if (!rel && url.pathname.startsWith('/bench-results/')) rel = `bench/results/${url.pathname.slice('/bench-results/'.length)}`;
  if (!rel) rel = `public${url.pathname}`;
  const file = normalize(join(ROOT, rel));
  if (!file.startsWith(ROOT)) return false;
  try {
    const st = await stat(file);
    if (!st.isFile()) return false;
    const headers: Record<string, string> = { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' };
    if (url.pathname === '/sw.js') headers['Service-Worker-Allowed'] = '/';
    res.writeHead(200, headers);
    res.end(await readFile(file));
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ server

function sid(req: IncomingMessage, url: URL): string {
  const h = req.headers['x-wp-session'];
  const v = (Array.isArray(h) ? h[0] : h) ?? url.searchParams.get('s') ?? 'default';
  return /^[\w-]{1,64}$/.test(v) ? v : 'default';
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      try {
        resolveBody(req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw);
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function payloadOf(r: Reply): Buffer {
  if (r.raw) return r.raw;
  return r.body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(r.body));
}

function send(res: ServerResponse, r: Reply): Buffer {
  const payload = payloadOf(r);
  res.writeHead(r.status, { 'Content-Type': r.raw ? (r.contentType ?? 'application/octet-stream') : 'application/json', 'Cache-Control': 'no-store', ...r.headers });
  res.end(payload);
  return payload;
}

async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  let closed = false;
  res.on('close', () => {
    closed = true;
  });
  const id = sid(req, url);
  const net = link(id, () => closed || res.destroyed);

  const wireBytes = Number(req.headers['content-length'] ?? 0) + 400;
  let body: Buffer;
  try {
    body = await readBody(req);
  } catch {
    if (!res.headersSent) send(res, { status: 400, body: { error: 'bad body' } });
    return;
  }
  // Request travels to the server.
  if (!(await net.travel(wireBytes))) return;
  if (!url.pathname.startsWith('/pulse/')) {
    const d = session(id);
    d.requests += 1;
    d.bytesIn += Number(req.headers['content-length'] ?? 0);
  }

  const match = routes.find((r) => r.method === req.method && r.path.test(url.pathname));
  let reply: Reply;
  if (!match) {
    reply = { status: 404, body: { error: 'not found' } };
  } else {
    const data = session(id);
    const key = req.headers['idempotency-key'];
    const idemKey = match.write && typeof key === 'string' ? `${req.method} ${url.pathname} ${key}` : null;
    const cached = idemKey ? data.idem.get(idemKey) : undefined;
    if (cached) {
      data.replays += 1;
      reply = { status: cached.status, body: cached.body, headers: { 'Idempotent-Replay': 'true' } };
    } else {
      const ctx: Ctx = {
        req,
        url,
        sid: id,
        data,
        body,
        json<T>() {
          return (body.length ? JSON.parse(body.toString('utf8')) : {}) as T;
        },
      };
      try {
        reply = await match.handler(ctx, (url.pathname.match(match.path) ?? []).slice(1));
      } catch {
        reply = { status: 400, body: { error: 'bad request' } };
      }
      if (idemKey && reply.status < 500) data.idem.set(idemKey, { status: reply.status, body: reply.body });
    }
    // Weak link: the write was applied but the response never makes it back.
    const s = net.state();
    if (match.write && s && !s.down && s.loss >= 0.05 && Math.random() < s.loss * 1.5) {
      req.socket.destroy();
      return;
    }
  }

  const payloadSize = payloadOf(reply).length;
  if (!(await net.travel(payloadSize + 300))) return;
  const sent = send(res, reply);
  if (url.pathname.startsWith('/api/')) session(id).bytesOut += sent.length;
}

export function createAppServer() {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/pulse/')) {
        await handleApi(req, res, url);
        return;
      }
      if (url.pathname.startsWith('/lab/')) {
        let body: Buffer = Buffer.alloc(0);
        if (req.method !== 'GET') body = await readBody(req);
        const r = await lab(req, url, body);
        send(res, r ?? { status: 404, body: { error: 'not found' } });
        return;
      }
      if (req.method === 'GET' && (await serveStatic(url, res))) return;
      send(res, { status: 404, body: { error: 'not found' } });
    } catch (err) {
      if (!res.headersSent) send(res, { status: 500, body: { error: String(err) } });
      else res.destroy();
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createAppServer();
  const explicit = process.env.PORT !== undefined;
  let port = PORT;
  server.on('error', (err: NodeJS.ErrnoException) => {
    // Port taken (often an earlier `npm start` still running): try the next one, unless PORT was set explicitly.
    if (err.code === 'EADDRINUSE' && !explicit && port < PORT + 10) {
      console.log(`Port ${port} is busy, trying ${port + 1}…`);
      port += 1;
      server.listen(port);
      return;
    }
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Stop the other server (Ctrl+C in its terminal) or run: PORT=3000 npm start`);
      process.exit(1);
    }
    throw err;
  });
  server.on('listening', () => {
    console.log(`WebPulse demo running at http://localhost:${port}`);
    console.log(`  Compare view:  http://localhost:${port}/compare`);
    console.log(`  Rider app:     http://localhost:${port}/app`);
    console.log(`  Benchmarks:    http://localhost:${port}/results`);
  });
  server.listen(port);

  // On a public server, drop sessions nobody has used for 2 hours (and keep at most 2,000),
  // so memory does not grow forever. Each visitor and each Compare phone has its own session.
  setInterval(() => {
    const stale = staleSessions(2 * 60 * 60 * 1000, 2000);
    stopScenario(stale);
    stale.forEach(resetSession);
  }, 10 * 60 * 1000).unref();
}
