# WebPulse benchmark results

Headless Chromium 158.0.8127.36 · Node v22.23.5 · 2 CPU · emulated network. Generated 2026-12-06T03:43:38.598Z.

| Across 5 scenarios | Standard app | Offline-first | **WebPulse** |
|---|---:|---:|---:|
| Orders completed | 32 | 38.5 | **40** |
| Errors shown to the rider | 2 | 7 | **0** |
| Time stuck on spinners | 138.1 s | 63.0 s | **23.6 s** |
| Data over the link (up + down) | 12,054 KB | 14,276 KB | **7,528 KB** |
| Lost actions / duplicate payments | 0 / 0 | 0 / 0 | **0 / 0** |

## Metro tunnel

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 6 | 7 | 8 |
| Errors shown to rider | 1 | 5 | 0 |
| Time stuck on spinners | 30.6 s | 11.0 s | 2.0 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,979 KB | 2,133 KB | 1,262 KB |
| Downloaded over the link | 351 KB | 408 KB | 252 KB |
| Median action → server ack | 0.1 s | 0.5 s | 1.1 s |

WebPulse warning before the first drop: **14.8 s**

## Rural 4G

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 6 | 7.5 | 8 |
| Errors shown to rider | 0 | 1 | 0 |
| Time stuck on spinners | 32.6 s | 19.4 s | 9.0 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,829 KB | 2,285 KB | 1,106 KB |
| Downloaded over the link | 324 KB | 438 KB | 206 KB |
| Median action → server ack | 0.2 s | 2.1 s | 2.4 s |

WebPulse warning before the first drop: **15.6 s**

## Leaving Wi-Fi

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 8 | 8 | 8 |
| Errors shown to rider | 1 | 0 | 0 |
| Time stuck on spinners | 13.9 s | 7.5 s | 1.5 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,743 KB | 2,437 KB | 1,553 KB |
| Downloaded over the link | 467 KB | 467 KB | 311 KB |
| Median action → server ack | 0.1 s | 0.3 s | 0.3 s |

WebPulse warning before the first drop: **11.4 s**

## Lift / basement

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 7 | 8 | 8 |
| Errors shown to rider | 0 | 1 | 0 |
| Time stuck on spinners | 24.1 s | 10.5 s | 1.9 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,133 KB | 2,438 KB | 1,550 KB |
| Downloaded over the link | 409 KB | 465 KB | 307 KB |
| Median action → server ack | 0.1 s | 0.6 s | 1.1 s |

WebPulse warning before the first drop: **3.5 s**

## Crowded market

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 5 | 8 | 8 |
| Errors shown to rider | 0 | 0 | 0 |
| Time stuck on spinners | 37.0 s | 14.6 s | 9.3 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,525 KB | 2,739 KB | 824 KB |
| Downloaded over the link | 295 KB | 467 KB | 157 KB |
| Median action → server ack | 0.6 s | 7.0 s | 2.7 s |

WebPulse warning before the first drop: **4.2 s**

## Dead-Zone Memory (daily commute)

| Day | Warning before the tunnel |
|---|---:|
| 1 | 1.0 s |
| 2 | 27.8 s |
| 3 | 27.8 s |
| 4 | 32.0 s |

## Predictor (held-out scenarios)

Precision 84% · recall 56% (≥3 s warning) · median warning 10.9 s · 6719 probe samples · horizon 15 s.
