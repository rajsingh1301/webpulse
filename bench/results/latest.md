# WebPulse benchmark results

Headless Chromium 158.0.8127.36 · Node v22.23.5 · 2 CPU · emulated network. Generated 2026-12-06T03:21:55.077Z.

| Across 5 scenarios | Standard app | Offline-first | **WebPulse** |
|---|---:|---:|---:|
| Orders completed | 30.5 | 39 | **40** |
| Errors shown to the rider | 2.5 | 7.5 | **0** |
| Time stuck on spinners | 149.8 s | 59.5 s | **30.5 s** |
| Data over the link (up + down) | 11,685 KB | 14,312 KB | **8,700 KB** |
| Lost actions / duplicate payments | 0 / 0 | 0 / 0 | **0 / 0** |

## Metro tunnel

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 6 | 7 | 8 |
| Errors shown to rider | 1 | 5 | 0 |
| Time stuck on spinners | 30.6 s | 10.9 s | 2.6 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,979 KB | 2,133 KB | 1,257 KB |
| Downloaded over the link | 351 KB | 408 KB | 255 KB |
| Median action → server ack | 0.1 s | 0.5 s | 1.1 s |

WebPulse warning before the first drop: **9.8 s**

## Rural 4G

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 5.5 | 8 | 8 |
| Errors shown to rider | 1 | 1 | 0 |
| Time stuck on spinners | 35.0 s | 17.4 s | 10.6 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,677 KB | 2,439 KB | 1,551 KB |
| Downloaded over the link | 322 KB | 467 KB | 234 KB |
| Median action → server ack | 0.3 s | 1.8 s | 2.3 s |

WebPulse warning before the first drop: **7.5 s**

## Leaving Wi-Fi

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 7.5 | 8 | 8 |
| Errors shown to rider | 0 | 0 | 0 |
| Time stuck on spinners | 18.1 s | 7.5 s | 5.5 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,437 KB | 2,438 KB | 1,993 KB |
| Downloaded over the link | 438 KB | 467 KB | 367 KB |
| Median action → server ack | 0.1 s | 0.3 s | 0.4 s |

WebPulse warning before the first drop: **5.7 s**

## Lift / basement

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 7 | 8 | 8 |
| Errors shown to rider | 0 | 1.5 | 0 |
| Time stuck on spinners | 24.0 s | 10.4 s | 1.8 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,132 KB | 2,438 KB | 1,550 KB |
| Downloaded over the link | 410 KB | 465 KB | 306 KB |
| Median action → server ack | 0.1 s | 0.5 s | 1.1 s |

WebPulse warning before the first drop: **3.7 s**

## Crowded market

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 4.5 | 8 | 8 |
| Errors shown to rider | 0.5 | 0 | 0 |
| Time stuck on spinners | 42.1 s | 13.3 s | 10.0 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,672 KB | 2,590 KB | 975 KB |
| Downloaded over the link | 266 KB | 467 KB | 211 KB |
| Median action → server ack | 0.5 s | 8.1 s | 2.5 s |

WebPulse warning before the first drop: **28.4 s**

## Dead-Zone Memory (daily commute)

| Day | Warning before the tunnel |
|---|---:|
| 1 | 1.1 s |
| 2 | 27.8 s |
| 3 | 27.9 s |
| 4 | 32.0 s |

## Predictor (held-out scenarios)

Precision 82% · recall 54% (≥3 s warning) · median warning 10.7 s · 6459 probe samples · horizon 15 s.
