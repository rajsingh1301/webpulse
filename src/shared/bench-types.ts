/** Format of bench/results/latest.json (written by `npm run bench`, read by the Results page). */
export type BenchMode = 'baseline' | 'reactive' | 'predictive';

export interface ModeResult {
  ordersCompleted: number;
  errorsShown: number;
  blockedMs: number;
  lostActions: number;
  duplicatePayments: number;
  /** request bytes that crossed the emulated link */
  bytesUp: number;
  /** response bytes that crossed the emulated link (API + images) */
  bytesDown: number;
  /** median ms from rider action to server acknowledgement */
  medianSyncMs: number | null;
  /** predictive only: seconds of warning before the first outage (0 = none) */
  leadSec: number | null;
}

export interface ScenarioResult {
  id: string;
  name: string;
  runs: number;
  modes: Record<BenchMode, ModeResult>;
}

export interface PredictorEval {
  /** share of warnings that were followed by an outage within the horizon */
  precision: number;
  /** share of outages that got at least 3 s of warning */
  recall: number;
  medianLeadSec: number;
  horizonSec: number;
  samples: number;
}

export interface BenchResults {
  generatedAt: string;
  environment: string;
  scenarios: ScenarioResult[];
  commute: Array<{ day: number; leadSec: number }>;
  predictor: {
    trainedOn: string;
    heldOut: PredictorEval;
    features: string[];
    weights: number[];
    bias: number;
  } | null;
}
