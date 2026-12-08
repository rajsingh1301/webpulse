/**
 * In-memory data for the demo rider app, kept separately per session so the
 * Compare page can run three apps side by side against one server.
 */

import type { EarningsSummary, OrderDetail, OrderStatus, OrderSummary, Truth } from '../src/shared/types.ts';

export type { OrderDetail, OrderStatus, OrderSummary };

export interface Payment {
  id: string;
  orderId: string;
  amount: number;
  method: 'upi' | 'cash';
  actionId: string;
  at: number;
}

export interface SessionData {
  orders: Map<string, OrderDetail>;
  payments: Payment[];
  proofs: Array<{ orderId: string; bytes: number; type: string; actionId: string }>;
  events: number;
  /** every write that reached the server, keyed by the client's action id */
  received: Map<string, number>;
  /** idempotency key -> cached response */
  idem: Map<string, { status: number; body: unknown }>;
  replays: number;
  /** request body bytes received over the emulated link (including retries) */
  bytesIn: number;
  /** response bytes sent over the emulated link */
  bytesOut: number;
  requests: number;
}

const CUSTOMERS = [
  ['Aarav Sharma', 'Lajpat Nagar II', 'Near Central Market gate 3'],
  ['Priya Nair', 'Hauz Khas Village', 'Opposite the deer park entrance'],
  ['Rohan Gupta', 'Karol Bagh', 'Above the sweet shop, 2nd floor'],
  ['Ananya Iyer', 'Saket', 'Tower B, ask the guard to call'],
  ['Kabir Singh', 'Rajouri Garden', 'Blue gate, beside the temple'],
  ['Meera Joshi', 'Mayur Vihar Phase 1', 'Pocket 4, flat 112'],
  ['Arjun Verma', 'Dwarka Sector 10', 'Behind the metro station parking'],
  ['Sana Khan', 'Connaught Place', 'Inner circle, block F, office 21'],
] as const;

const MENU = [
  ['Paneer butter masala', 260],
  ['Garlic naan', 60],
  ['Dal makhani', 220],
  ['Jeera rice', 140],
  ['Masala chai (flask)', 120],
  ['Gulab jamun (4)', 90],
  ['Veg biryani', 240],
  ['Cold coffee', 110],
] as const;

function seedOrder(i: number): OrderDetail {
  const [customer, area, landmark] = CUSTOMERS[i];
  const items = Array.from({ length: 2 + (i % 3) }, (_, k) => {
    const [name, price] = MENU[(i + k * 3) % MENU.length];
    return { name, qty: 1 + ((i + k) % 2), price };
  });
  const amount = items.reduce((s, it) => s + it.qty * it.price, 0) + 30;
  return {
    id: `ORD-${1041 + i}`,
    customer,
    area,
    amount,
    payment: i % 3 === 1 ? 'prepaid' : 'cod',
    status: 'assigned',
    eta: `${12 + i * 6} min`,
    phone: `+91 98${(10000000 + i * 1234567).toString().slice(0, 8)}`,
    address: `House ${12 + i * 7}, ${area}, New Delhi`,
    landmark,
    instructions:
      i % 2 === 0
        ? 'Call on arrival. Do not ring the bell, baby sleeping. Leave with security if not reachable after two calls.'
        : 'Contactless delivery preferred. Take a photo at the door as proof. Collect exact change if paying cash.',
    items,
    history: [
      { at: '09:12', text: 'Order placed' },
      { at: '09:14', text: 'Restaurant accepted' },
      { at: '09:31', text: 'Assigned to you' },
    ],
    route: Array.from({ length: 8 }, (_, s) => ({
      step: s + 1,
      text: ['Head east on Ring Road', 'Take the flyover', 'Turn left at the signal', 'Continue past the petrol pump', 'Turn right into the colony lane', 'Pass the park on your left', 'Take the second gate', 'Destination on the right'][s],
      meters: 120 + ((i + 1) * (s + 3) * 37) % 900,
    })),
  };
}

const sessions = new Map<string, SessionData>();
/** when each session was last used, so idle ones can be dropped on a public server */
const lastSeen = new Map<string, number>();

export function session(id: string): SessionData {
  lastSeen.set(id, Date.now());
  let s = sessions.get(id);
  if (!s) {
    s = {
      orders: new Map(Array.from({ length: CUSTOMERS.length }, (_, i) => seedOrder(i)).map((o) => [o.id, o])),
      payments: [],
      proofs: [],
      events: 0,
      received: new Map(),
      idem: new Map(),
      replays: 0,
      bytesIn: 0,
      bytesOut: 0,
      requests: 0,
    };
    sessions.set(id, s);
  }
  return s;
}

export function resetSession(id: string): void {
  sessions.delete(id);
  lastSeen.delete(id);
}

/** Sessions idle for longer than `maxIdleMs`, plus the oldest ones beyond `maxCount`. */
export function staleSessions(maxIdleMs: number, maxCount: number, now = Date.now()): string[] {
  const byAge = [...lastSeen.entries()].sort((a, b) => a[1] - b[1]);
  const stale = new Set(byAge.filter(([, t]) => now - t > maxIdleMs).map(([id]) => id));
  const keep = byAge.filter(([id]) => !stale.has(id));
  for (const [id] of keep.slice(0, Math.max(0, keep.length - maxCount))) stale.add(id);
  return [...stale];
}

export function summaries(s: SessionData): OrderSummary[] {
  return [...s.orders.values()].map(({ id, customer, area, amount, payment, status, eta }) => ({
    id,
    customer,
    area,
    amount,
    payment,
    status,
    eta,
  }));
}

export function earnings(s: SessionData): EarningsSummary {
  const delivered = [...s.orders.values()].filter((o) => o.status === 'delivered');
  const paidOrders = new Set(s.payments.map((p) => p.orderId));
  const cash = s.payments.filter((p) => p.method === 'cash').reduce((a, p) => a + p.amount, 0);
  const upi = s.payments.filter((p) => p.method === 'upi').reduce((a, p) => a + p.amount, 0);
  return {
    delivered: delivered.length,
    collected: cash + upi,
    cash,
    upi,
    paidOrders: paidOrders.size,
    earnings: delivered.length * 45 + Math.round((cash + upi) * 0.02),
  };
}

export function truth(s: SessionData): Truth {
  const perOrder = new Map<string, number>();
  for (const p of s.payments) perOrder.set(p.orderId, (perOrder.get(p.orderId) ?? 0) + 1);
  const duplicatePayments = [...perOrder.values()].reduce((a, n) => a + Math.max(0, n - 1), 0);
  return {
    actions: [...s.received.keys()],
    duplicatePayments,
    payments: s.payments.length,
    delivered: [...s.orders.values()].filter((o) => o.status === 'delivered').length,
    proofs: s.proofs.length,
    proofBytes: s.proofs.reduce((a, p) => a + p.bytes, 0),
    events: s.events,
    idempotentReplays: s.replays,
    bytesIn: s.bytesIn,
    bytesOut: s.bytesOut,
    requests: s.requests,
  };
}
