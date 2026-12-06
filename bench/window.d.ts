// The demo app exposes a small handle for the benchmark runner (see src/app/main.ts).
import type { Metrics } from '../src/app/rider.ts';

declare global {
  interface Window {
    __wp: {
      app: { orders: unknown[] };
      run(scenario: string, startAt: number, autopilot: boolean): Promise<void>;
      stop(): void;
      snapshot(): { metrics: Metrics; outbox: number; transitions: Array<{ t: number; from: string; to: string }> };
    };
  }
}
export {};
