/**
 * Delivery map for an order, as SVG, in two qualities:
 *  - 'hd'   detailed city blocks and an exact route (~60-70 KB)
 *  - 'lite' main roads and a simplified route (~3 KB)
 * Deterministic per order, so caching and benchmarks are repeatable.
 */
import { rng } from '../src/shared/scenarios.ts';

const W = 640;
const H = 360;

export function orderMap(orderId: string, quality: 'hd' | 'lite'): string {
  const rand = rng(hash(orderId));
  const hd = quality === 'hd';
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`);
  parts.push(`<rect width="${W}" height="${H}" fill="#eef1f4"/>`);

  // Blocks: many small polygons in HD (that is what makes real map tiles heavy).
  if (hd) {
    for (let bx = 0; bx < W; bx += 26) {
      for (let by = 0; by < H; by += 22) {
        const pts: string[] = [];
        const cx = bx + 13;
        const cy = by + 11;
        const n = 5 + Math.floor(rand() * 3);
        for (let k = 0; k < n; k++) {
          const a = (k / n) * Math.PI * 2;
          const r = 7 + rand() * 4;
          pts.push(`${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r * 0.8).toFixed(2)}`);
        }
        const shade = 215 + Math.floor(rand() * 25);
        parts.push(`<polygon points="${pts.join(' ')}" fill="rgb(${shade},${shade},${shade + 6})"/>`);
      }
    }
    // Parks
    for (let k = 0; k < 6; k++) {
      parts.push(`<ellipse cx="${(rand() * W).toFixed(1)}" cy="${(rand() * H).toFixed(1)}" rx="${(20 + rand() * 30).toFixed(1)}" ry="${(12 + rand() * 20).toFixed(1)}" fill="#cfe8cf"/>`);
    }
  }

  // Roads
  const roadW = hd ? 6 : 8;
  for (let x = 40; x < W; x += hd ? 80 : 160) parts.push(`<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="#fff" stroke-width="${roadW}"/>`);
  for (let y = 30; y < H; y += hd ? 70 : 140) parts.push(`<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="#fff" stroke-width="${roadW}"/>`);
  parts.push(`<line x1="0" y1="${H * 0.62}" x2="${W}" y2="${H * 0.38}" stroke="#ffd98a" stroke-width="${roadW + 4}"/>`);

  // Route from restaurant (left) to customer (right)
  const start = { x: 60, y: 60 + rand() * 240 };
  const end = { x: 580, y: 60 + rand() * 240 };
  const steps = hd ? 120 : 8;
  const route: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const wobble = Math.sin(k * Math.PI * 3 + rand() * 0.3) * 40 * (1 - Math.abs(0.5 - k));
    route.push(`${(start.x + (end.x - start.x) * k).toFixed(hd ? 2 : 0)},${(start.y + (end.y - start.y) * k + wobble).toFixed(hd ? 2 : 0)}`);
  }
  parts.push(`<polyline points="${route.join(' ')}" fill="none" stroke="#0f766e" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`);
  parts.push(`<circle cx="${start.x}" cy="${start.y.toFixed(0)}" r="9" fill="#f59e0b" stroke="#fff" stroke-width="3"/>`);
  parts.push(`<circle cx="${end.x}" cy="${end.y.toFixed(0)}" r="10" fill="#dc2626" stroke="#fff" stroke-width="3"/>`);
  parts.push('</svg>');
  return parts.join('');
}

function hash(s: string): number {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619) >>> 0;
  return x;
}
