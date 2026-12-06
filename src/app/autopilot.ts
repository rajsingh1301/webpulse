import { sleep } from './dom.ts';
import type { RiderApp } from './rider.ts';

/**
 * Scripted rider: the same sequence of taps and the same "human" patience in
 * every mode, so runs are comparable. A step is retried up to 3 times with a
 * 2 s pause (what a person does after an error), then abandoned.
 */
export async function runAutopilot(app: RiderApp, deadline: number, shouldStop: () => boolean = () => false): Promise<void> {
  const think = (ms: number) => sleep(ms);
  const attempt = async (fn: () => Promise<boolean>): Promise<boolean> => {
    for (let i = 0; i < 3; i++) {
      if (await fn()) return true;
      if (shouldStop()) return false;
      await sleep(2000);
    }
    app.metrics.gaveUp += 1;
    return false;
  };

  if (!app.orders.length) await attempt(() => app.loadOrders());
  let pay: 'upi' | 'cash' = 'upi';

  for (const o of [...app.orders]) {
    if (Date.now() > deadline || shouldStop()) break;
    if (app.statusOf(o.id) === 'delivered' && !app.needsPayment(o.id)) continue;

    if (!(await attempt(() => app.openOrder(o.id)))) {
      await app.backToList();
      continue;
    }
    await think(1000);
    if (!(await attempt(() => app.pickUp(o.id)))) continue;
    // Riding from the restaurant to the customer.
    await think(3500);
    if (!(await attempt(() => app.deliver(o.id)))) continue;
    if (app.needsPayment(o.id)) {
      await think(1000);
      if (!(await attempt(() => app.collect(o.id, pay)))) continue;
      pay = pay === 'upi' ? 'cash' : 'upi';
    }
    app.metrics.ordersCompleted += 1;
    void app.track('order_completed', o.id);
    await think(800);
    await app.backToList();
    await think(1500);
  }
}
