// The real SDK running in Node against the real server (Node has fetch, Blob,
// AbortController and CompressionStream; storage falls back to memory).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../server/index.ts';
import { createWebPulse, gzip, type WebPulse } from '../src/sdk/index.ts';
import type { Truth } from '../src/shared/types.ts';

const server = createAppServer();
let base = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const make = (session: string): WebPulse =>
  createWebPulse({ mode: 'predictive', headers: { 'x-wp-session': session }, namespace: session, pingUrl: `${base}/pulse/ping` });
const truth = async (s: string) => (await (await fetch(`${base}/lab/truth?s=${s}`)).json()) as Truth;
const until = async (cond: () => boolean, ms: number) => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  return cond();
};

test('gzip helper produces standard gzip', async () => {
  const text = JSON.stringify({ trail: Array.from({ length: 50 }, (_, i) => ({ lat: 28.6 + i / 1e4, lon: 77.2 })) });
  const gz = Buffer.from(await (await gzip(text)).arrayBuffer());
  assert.ok(gz.length < text.length);
  assert.equal(gunzipSync(gz).toString('utf8'), text);
});

test('reads cache responses and writes sync with an idempotency key', async () => {
  const p = make('sdk1');
  await p.start();
  const r = await p.get<unknown[]>(`${base}/api/orders`);
  assert.equal(r.source, 'network');
  assert.equal(r.data.length, 8);
  assert.equal(p.mediaQuality(), 'high');
  const h = await p.send('POST', `${base}/api/payments`, { orderId: 'ORD-1041', amount: 100, method: 'upi', actionId: 'p1' }, { priority: 'critical', key: 'p1' });
  await h.synced;
  const t = await truth('sdk1');
  assert.equal(t.payments, 1);
  assert.deepEqual(t.actions, ['p1']);
  p.stop();
});

test('goes offline, queues writes, serves cache, and drains on recovery', async () => {
  const s = 'sdk2';
  const p = make(s);
  await p.start();
  await p.get(`${base}/api/orders/ORD-1042`);
  let syncRuns = 0;
  p.every('orders', () => syncRuns++, { healthy: 60_000 });

  await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: s, state: { rtt: 50, kbps: 0, loss: 1, down: true } }) });
  assert.ok(await until(() => p.level === 'offline', 12_000), 'detects offline');
  assert.equal(p.getState().sync[0].everyMs, null, 'sync paused while offline');

  const cached = await p.get(`${base}/api/orders/ORD-1042`);
  assert.equal(cached.source, 'cache');
  const h = await p.send('POST', `${base}/api/orders/ORD-1042/status`, { status: 'picked', actionId: 'q1' }, { key: 'q1' });
  assert.equal(p.getState().outbox.size, 1);

  await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: s, state: null }) });
  await h.synced;
  assert.ok(await until(() => syncRuns > 0, 3000), 'sync caught up after recovery');
  assert.deepEqual((await truth(s)).actions, ['q1']);
  assert.equal(p.getState().outbox.size, 0);
  p.stop();
});

test('keepReady saves items while healthy, so they open offline with no warning', async () => {
  const s = 'sdk-ready';
  const p = make(s);
  await p.start();
  const order = `${base}/api/orders/ORD-1043`;
  const map = `${base}/api/orders/ORD-1043/map?q=lite`;
  p.keepReady(() => [order, { url: map, as: 'blob' }], { everyMs: 60_000 });
  assert.ok(await until(() => p.getState().cacheEntries >= 2, 8_000), 'saved both items while healthy');
  assert.ok(p.getState().ledger.some((e) => e.text.startsWith('Kept 2 next screens ready offline')));

  // Sudden drop with no warning: the network is simply gone.
  await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: s, state: { rtt: 50, kbps: 0, loss: 1, down: true } }) });
  assert.ok(await until(() => p.level === 'offline', 12_000), 'detects offline');
  const r = await p.get(order);
  assert.equal(r.source, 'cache');
  const b = await p.getBlob(map);
  assert.equal(b.source, 'cache');
  p.stop();
  await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: s, state: null }) });
});
