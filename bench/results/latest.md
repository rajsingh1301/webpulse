# WebPulse benchmark results

Headless Chromium 153.0.8010.12 · Node v22.14.0 · 10 CPU · emulated network. Generated 2026-12-08T01:46:32.004Z.

| Across 5 scenarios | Standard app | Offline-first | **WebPulse** |
|---|---:|---:|---:|
| Orders completed | 32 | 39 | **40** |
| Errors shown to the rider | 2 | 4 | **0** |
| Time stuck on spinners | 143.8 s | 57.1 s | **26.9 s** |
| Data over the link (up + down) | 11,722 KB | 14,229 KB | **7,719 KB** |
| Lost actions / duplicate payments | 0 / 0.5 | 0 / 0 | **0 / 0** |

## Metro tunnel

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 6 | 8 | 8 |
| Errors shown to rider | 1 | 1 | 0 |
| Time stuck on spinners | 31.8 s | 11.1 s | 2.1 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,980 KB | 2,440 KB | 1,111 KB |
| Downloaded over the link | 324 KB | 425 KB | 257 KB |
| Median action → server ack | 0.1 s | 1.1 s | 1.1 s |

WebPulse warning before the first drop: **15.8 s**

## Rural 4G

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 6 | 8 | 8 |
| Errors shown to rider | 0.5 | 0 | 0 |
| Time stuck on spinners | 35.2 s | 18.2 s | 9.8 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,828 KB | 2,438 KB | 1,253 KB |
| Downloaded over the link | 323 KB | 427 KB | 237 KB |
| Median action → server ack | 0.3 s | 2.3 s | 3.0 s |

WebPulse warning before the first drop: **11.9 s**

## Leaving Wi-Fi

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 8 | 8 | 8 |
| Errors shown to rider | 0 | 0 | 0 |
| Time stuck on spinners | 15.3 s | 7.5 s | 1.4 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,439 KB | 2,440 KB | 1,554 KB |
| Downloaded over the link | 467 KB | 485 KB | 295 KB |
| Median action → server ack | 0.1 s | 0.4 s | 0.2 s |

WebPulse warning before the first drop: **12.1 s**

## Lift / basement

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 7 | 7 | 8 |
| Errors shown to rider | 0 | 3 | 0 |
| Time stuck on spinners | 24.1 s | 7.3 s | 2.2 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,134 KB | 2,134 KB | 1,405 KB |
| Downloaded over the link | 410 KB | 397 KB | 290 KB |
| Median action → server ack | 0.1 s | 0.5 s | 1.0 s |

WebPulse warning before the first drop: **3.9 s**

## Crowded market

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 5 | 8 | 8 |
| Errors shown to rider | 0.5 | 0 | 0 |
| Time stuck on spinners | 37.4 s | 13.0 s | 11.4 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0.5 | 0 | 0 |
| Uploaded over the link | 1,523 KB | 2,588 KB | 1,107 KB |
| Downloaded over the link | 295 KB | 456 KB | 212 KB |
| Median action → server ack | 0.4 s | 8.0 s | 2.7 s |

WebPulse warning before the first drop: **4.5 s**

## Dead-Zone Memory (daily commute)

| Day | Warning before the tunnel |
|---|---:|
| 1 | 1.0 s |
| 2 | 27.8 s |
| 3 | 27.8 s |
| 4 | 31.9 s |

## Predictor (held-out scenarios)

Precision 84% · recall 56% (≥3 s warning) · median warning 10.9 s · 6719 probe samples · horizon 15 s.
