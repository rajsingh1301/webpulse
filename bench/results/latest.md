# WebPulse benchmark results

Headless Chromium 158.0.8127.36 · Node v22.23.5 · 2 CPU · emulated network. Generated 2026-12-06T02:20:36.114Z.

| Across 5 scenarios | Standard app | Offline-first | **WebPulse** |
|---|---:|---:|---:|
| Orders completed | 32 | 38.5 | **40** |
| Errors shown to the rider | 1.5 | 6.5 | **0** |
| Time stuck on spinners | 143.2 s | 59.4 s | **27.7 s** |
| Uploaded over the link | 10,109 KB | 11,920 KB | **7,248 KB** |
| Lost actions / duplicate payments | 0 / 0 | 0 / 0 | **0 / 0** |

## Metro tunnel

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 6 | 6.5 | 8 |
| Errors shown to rider | 1 | 4.5 | 0 |
| Time stuck on spinners | 30.6 s | 9.6 s | 2.0 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,810 KB | 1,961 KB | 1,242 KB |
| Median action → server ack | 0.1 s | 0.5 s | 1.1 s |

WebPulse warning before the first drop: **16.2 s**

## Rural 4G

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 6 | 8 | 8 |
| Errors shown to rider | 0 | 0.5 | 0 |
| Time stuck on spinners | 34.2 s | 17.7 s | 9.2 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,810 KB | 2,566 KB | 1,536 KB |
| Median action → server ack | 0.2 s | 1.8 s | 2.3 s |

WebPulse warning before the first drop: **11.4 s**

## Leaving Wi-Fi

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 8 | 8 | 8 |
| Errors shown to rider | 0.5 | 0 | 0 |
| Time stuck on spinners | 14.9 s | 7.5 s | 1.8 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,717 KB | 2,415 KB | 1,536 KB |
| Median action → server ack | 0.1 s | 0.3 s | 0.3 s |

WebPulse warning before the first drop: **12.1 s**

## Lift / basement

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 7 | 8 | 8 |
| Errors shown to rider | 0 | 1.5 | 0 |
| Time stuck on spinners | 23.9 s | 10.4 s | 3.9 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 2,112 KB | 2,414 KB | 1,681 KB |
| Median action → server ack | 0.1 s | 0.5 s | 1.1 s |

WebPulse warning before the first drop: **4.0 s**

## Crowded market

2 runs per build, averaged.

| Metric | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 5 | 8 | 8 |
| Errors shown to rider | 0 | 0 | 0 |
| Time stuck on spinners | 39.6 s | 14.2 s | 10.7 s |
| Lost actions | 0 | 0 | 0 |
| Duplicate payments | 0 | 0 | 0 |
| Uploaded over the link | 1,660 KB | 2,565 KB | 1,252 KB |
| Median action → server ack | 0.5 s | 5.1 s | 2.6 s |

WebPulse warning before the first drop: **3.5 s**

## Dead-Zone Memory (daily commute)

| Day | Warning before the tunnel |
|---|---:|
| 1 | 0.0 s |
| 2 | 27.8 s |
| 3 | 27.8 s |
| 4 | 32.0 s |

## Predictor (held-out scenarios)

Precision 82% · recall 54% (≥3 s warning) · median warning 10.7 s · 6459 probe samples · horizon 15 s.
