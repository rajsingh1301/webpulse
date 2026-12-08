import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../server/index.ts';

const server = createAppServer();
let base = '';
before(async () => {
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const H = (s: string, extra: Record<string, string> = {}) => ({ 'x-wp-session': s, 'content-type': 'application/json', ...extra });

test('ping and orders work without emulation', async () => {
  const ping = await fetch(`${base}/pulse/ping`, { headers: H('t1') });
  assert.equal(ping.status, 200);
  const orders = (await (await fetch(`${base}/api/orders`, { headers: H('t1') })).json()) as Array<{ id: string }>;
  assert.equal(orders.length, 8);
  const detail = await fetch(`${base}/api/orders/${orders[0].id}`, { headers: H('t1') });
  assert.equal(detail.status, 200);
});

test('idempotency key applies a payment once', async () => {
  const body = JSON.stringify({ orderId: 'ORD-1041', amount: 300, method: 'upi', actionId: 'a1' });
  for (let i = 0; i < 3; i++) {
    const r = await fetch(`${base}/api/payments`, { method: 'POST', headers: H('t2', { 'idempotency-key': 'k1' }), body });
    assert.equal(r.status, 201);
  }
  const t = (await (await fetch(`${base}/lab/truth?s=t2`)).json()) as { payments: number; idempotentReplays: number; duplicatePayments: number };
  assert.equal(t.payments, 1);
  assert.equal(t.idempotentReplays, 2);
  assert.equal(t.duplicatePayments, 0);
});

test('without a key, retries duplicate the payment', async () => {
  const body = JSON.stringify({ orderId: 'ORD-1042', amount: 300, method: 'cash' });
  await fetch(`${base}/api/payments`, { method: 'POST', headers: H('t3'), body });
  await fetch(`${base}/api/payments`, { method: 'POST', headers: H('t3'), body });
  const t = (await (await fetch(`${base}/lab/truth?s=t3`)).json()) as { duplicatePayments: number };
  assert.equal(t.duplicatePayments, 1);
});

test('gzip request bodies are accepted', async () => {
  const { gzipSync } = await import('node:zlib');
  const body = gzipSync(JSON.stringify({ status: 'picked', actionId: 'z1' }));
  const r = await fetch(`${base}/api/orders/ORD-1043/status`, { method: 'POST', headers: H('t4', { 'content-encoding': 'gzip' }), body });
  assert.equal(r.status, 200);
});

test('manual emulation delays and outages hold requests', async () => {
  await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: 't5', state: { rtt: 400, kbps: 5000, loss: 0, down: false } }) });
  let t0 = Date.now();
  await fetch(`${base}/pulse/ping`, { headers: H('t5') });
  assert.ok(Date.now() - t0 >= 350, 'rtt applied');

  await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: 't5', state: { rtt: 50, kbps: 5000, loss: 0, down: true } }) });
  t0 = Date.now();
  await assert.rejects(fetch(`${base}/pulse/ping`, { headers: H('t5'), signal: AbortSignal.timeout(800) }));
  assert.ok(Date.now() - t0 >= 750);
  await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: 't5', state: null }) });
  const ok = await fetch(`${base}/pulse/ping`, { headers: H('t5') });
  assert.equal(ok.status, 200);
});

test('scenario start reports state', async () => {
  const r = (await (await fetch(`${base}/lab/start`, { method: 'POST', body: JSON.stringify({ sessions: ['t6'], scenario: 'metro-tunnel', delayMs: 0 }) })).json()) as { startAt: number };
  assert.ok(r.startAt > 0);
  const s = (await (await fetch(`${base}/lab/state?s=t6`)).json()) as { scenario: string; state: { rtt: number } };
  assert.equal(s.scenario, 'metro-tunnel');
  assert.ok(s.state.rtt > 0);
});

test('manual network settings are validated', async () => {
  const bad = await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: 't7', state: { rtt: -5, kbps: 100, loss: 0, down: false } }) });
  assert.equal(bad.status, 400);
  assert.match(((await bad.json()) as { error: string }).error, /rtt/);
  const badLoss = await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: 't7', state: { rtt: 50, kbps: 100, loss: 5, down: false } }) });
  assert.equal(badLoss.status, 400);
  const ok = await fetch(`${base}/lab/manual`, { method: 'POST', body: JSON.stringify({ session: 't7', state: { rtt: 50, kbps: 100, loss: 0.05, down: false } }) });
  assert.equal(ok.status, 200);
});

test('idle sessions are found for cleanup, oldest first beyond the cap', async () => {
  const { session, staleSessions, resetSession } = await import('../server/data.ts');
  const ids = ['gc-a', 'gc-b', 'gc-c'];
  for (const id of ids) session(id);
  const now = Date.now();
  // Nothing is idle yet; a cap of 2 among these three drops only the oldest.
  assert.deepEqual(staleSessions(60_000, Infinity, now).filter((id) => ids.includes(id)), []);
  const capped = staleSessions(60_000, 2, now).filter((id) => ids.includes(id));
  assert.ok(!capped.includes('gc-c'), 'newest kept');
  // Three hours later, all of them are idle.
  const later = staleSessions(2 * 60 * 60 * 1000, 10_000, now + 3 * 60 * 60 * 1000);
  for (const id of ids) assert.ok(later.includes(id));
  ids.forEach(resetSession);
  assert.ok(!staleSessions(0, 0, now + 1).some((id) => ids.includes(id)), 'reset removes them');
});
