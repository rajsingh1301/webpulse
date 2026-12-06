import type { PulseState, WebPulse } from './pulse.ts';

/** The one React API we need, so the SDK has no dependency on React itself. */
export interface ReactLike {
  useSyncExternalStore<T>(subscribe: (cb: () => void) => () => void, getSnapshot: () => T): T;
}

/**
 * Create a `useNetworkForecast` hook bound to your React instance:
 *
 *   import * as React from 'react';
 *   const useNetworkForecast = createReactHook(React);
 *   const { level, forecast } = useNetworkForecast(pulse);
 */
export function createReactHook(react: ReactLike): (pulse: WebPulse) => PulseState {
  return (pulse: WebPulse) => react.useSyncExternalStore(pulse.subscribe, pulse.getState);
}
