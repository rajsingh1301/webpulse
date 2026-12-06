# WebPulse benchmark results

Headless Chromium 158.0.8127.36 · Node v22.23.5 · 2 CPU · emulated network. Generated 2026-12-06T01:55:49.304Z.

| Across 5 scenarios | Standard app | Offline-first | **WebPulse** |
|---|---:|---:|---:|
| Orders completed | 32 | 38.5 | **40** |
| Errors shown to the rider | 1 | 6.5 | **0** |
| Time stuck on spinners | 145.0 s | 64.5 s | **33.7 s** |
| Uploaded over the link | 10,254 KB | 11,916 KB | **7,828 KB** |
| Lost actions / duplicate payments | 0 / 0 | 0 / 0 | **0 / 0** |

## Metro tunnel

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 6 | 7 | 8 |
| Errors shown to rider | 1 | 5 | 0 |
| Time stuck on spinners | 30.6 s | 11.7 s | 1.9 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,112 KB | 2,113 KB | 1,243 KB |
| Median action → server ack | 0.1 s | 0.7 s | 1.5 s |

WebPulse warning before the first drop: **14.6 s**

## Rural 4G

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 6 | 8 | 8 |
| Errors shown to rider | 0 | 0.5 | 0 |
| Time stuck on spinners | 34.7 s | 17.3 s | 10.5 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,809 KB | 2,413 KB | 1,682 KB |
| Median action → server ack | 0.2 s | 2.5 s | 2.7 s |

WebPulse warning before the first drop: **14.2 s**

## Leaving Wi-Fi

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 8 | 8 | 8 |
| Errors shown to rider | 0 | 0 | 0 |
| Time stuck on spinners | 15.8 s | 7.5 s | 2.8 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,563 KB | 2,413 KB | 1,535 KB |
| Median action → server ack | 0.1 s | 0.2 s | 0.4 s |

WebPulse warning before the first drop: **12.1 s**

## Lift / basement

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 7 | 8 | 8 |
| Errors shown to rider | 0 | 1 | 0 |
| Time stuck on spinners | 24.0 s | 10.6 s | 5.9 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,111 KB | 2,413 KB | 1,828 KB |
| Median action → server ack | 0.1 s | 0.6 s | 1.1 s |

WebPulse warning before the first drop: **3.1 s**

## Crowded market

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 5 | 7.5 | 8 |
| Errors shown to rider | 0 | 0 | 0 |
| Time stuck on spinners | 39.9 s | 17.4 s | 12.6 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,659 KB | 2,564 KB | 1,540 KB |
| Median action → server ack | 0.6 s | 7.7 s | 3.7 s |

WebPulse warning before the first drop: **0.3 s**

## Dead-Zone Memory (daily commute)

| Day | Warning before the tunnel |
|---|---:|
| 1 | 0.4 s |
| 2 | 27.9 s |
| 3 | 27.9 s |
| 4 | 32.0 s |

## Predictor (held-out scenarios)

Precision 85% · recall 53% (≥3 s warning) · median warning 10.9 s · 6493 probe samples · horizon 15 s.
