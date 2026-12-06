import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Outbox, type OutboxItem } from '../src/sdk/outbox.ts';
import { MemoryStore } from '../src/sdk/store.ts';
import type { Priority } from '../src/sdk/types.ts';

let seq = 0;
const item = (priority: Priority, label: string = priority): OutboxItem => ({
  id: `i${++seq}`, key: `k${seq}`, method: 'POST', url: '/x', body: '{}', contentType: 'application/json',
  priority, label, createdAt: seq, attempts: 0, nextAt: 0, bytes: 2,
});

test('sends critical first, then normal, then background', async () => {
  const sent: string[] = [];
  const ob = new Outbox(new MemoryStore(), async (it) => { sent.push(it.label); return 'ok'; });
  await ob.enqueue(item('background', 'bg'));
  await ob.enqueue(item('normal', 'n'));
  await ob.enqueue(item('critical', 'c'));
  await ob.drain();
  assert.deepEqual(sent, ['c', 'n', 'bg']);
  assert.equal(ob.size, 0);
});

test('maxPriority holds back lower classes', async () => {
  const sent: string[] = [];
  const ob = new Outbox(new MemoryStore(), async (it) => { sent.push(it.label); return 'ok'; });
  await ob.enqueue(item('background', 'bg'));
  await ob.enqueue(item('critical', 'c'));
  await ob.drain({ maxPriority: 'critical' });
  assert.deepEqual(sent, ['c']);
  assert.equal(ob.count('background'), 1);
});

test('retry keeps the item, backs off, and stops the batch', async () => {
  let calls = 0;
  const ob = new Outbox(new MemoryStore(), async () => { calls++; return 'retry'; });
  await ob.enqueue(item('critical'));
  await ob.enqueue(item('critical'));
  await ob.drain();
  assert.equal(calls, 1);
  assert.equal(ob.size, 2);
  assert.ok(ob.list()[0].nextAt > Date.now());
  await ob.drain();
  assert.equal(calls, 2, 'second item gets its own attempt');
  await ob.drain();
  assert.equal(calls, 2, 'back-off respected');
  await ob.drain({ force: true });
  assert.equal(calls, 3, 'force ignores back-off');
});

test('permanent failure drops the item and reports it', async () => {
  const failed: string[] = [];
  const ob = new Outbox(new MemoryStore(), async () => 'fail', { onFailed: (it) => failed.push(it.id) });
  await ob.enqueue(item('normal'));
  await ob.drain();
  assert.equal(ob.size, 0);
  assert.equal(failed.length, 1);
});

test('items survive a reload through the store', async () => {
  const store = new MemoryStore<OutboxItem>();
  const a = new Outbox(store, async () => 'retry');
  await a.enqueue(item('normal'));
  const b = new Outbox(store, async () => 'ok');
  await b.load();
  assert.equal(b.size, 1);
});
