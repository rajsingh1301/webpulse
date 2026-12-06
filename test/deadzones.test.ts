import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeadZoneMemory } from '../src/sdk/deadzones.ts';
import { geohash, geohashCenter, project } from '../src/sdk/geo.ts';

test('geohash matches known value', () => {
  assert.equal(geohash(57.64911, 10.40744, 11), 'u4pruydqqvj');
  const c = geohashCenter('u4pruydqqvj');
  assert.ok(Math.abs(c.lat - 57.64911) < 1e-4 && Math.abs(c.lon - 10.40744) < 1e-4);
});

test('project moves roughly the right distance east', () => {
  const p = project(28.6, 77.2, 1000, 90);
  assert.ok(Math.abs(p.lat - 28.6) < 1e-6);
  assert.ok(p.lon > 77.2);
});

test('memory learns, scores and survives a snapshot', () => {
  const m = new DeadZoneMemory();
  const here = { t: 1, lat: 28.6139, lon: 77.209, speed: 0, heading: null };
  m.observe(here);
  assert.equal(m.predict(here), null);
  m.recordDrop(here);
  assert.equal(m.size, 1);
  const hit = m.predict(here);
  assert.ok(hit && hit.risk > 0);
  const copy = new DeadZoneMemory(m.snapshot());
  assert.equal(copy.size, 1);
});

test('repeated drops raise confidence', () => {
  const m = new DeadZoneMemory();
  const p = { t: 1, lat: 28.6, lon: 77.2, speed: 0, heading: null };
  m.observe(p);
  m.recordDrop(p);
  const once = m.cellScore(geohash(28.6, 77.2, 7));
  m.observe({ ...p, lat: 28.7 });
  m.observe(p);
  m.recordDrop(p);
  const twice = m.cellScore(geohash(28.6, 77.2, 7));
  assert.ok(twice > 0.6 && once > 0.6);
});
