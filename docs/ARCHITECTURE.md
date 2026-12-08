# WebPulse architecture

WebPulse is a zero-dependency TypeScript SDK (under 9 KB gzipped) plus a demo app,
a network-emulating server and a benchmark lab that proves the SDK's effect.

```mermaid
flowchart LR
  subgraph Browser
    direction TB
    P[Heartbeat prober<br/>1–2 s, 2.5 s timeout] --> F[FeatureTracker<br/>median-filtered RTT, slope,<br/>jitter, loss, timeouts]
    R[Real requests<br/>passive RTT samples] --> F
    G[GPS fixes] --> M[Dead-Zone Memory<br/>geohash cells, on-device]
    F --> L[Logistic risk model]
    L --> FC[Forecaster<br/>max of trend & memory risk,<br/>hysteresis, ETA]
    M --> FC
    FC -->|green / amber / red / offline| PE[Policy engine]
    PE --> O[(Durable outbox<br/>IndexedDB, priorities,<br/>idempotency keys)]
    PE --> C[(Response cache<br/>Cache Storage)]
    PE --> MED[Payload shaping<br/>gzip JSON, downscale photos]
    PE --> CP[Compute placement<br/>server ↔ device]
    SW[Service worker<br/>app shell offline]
  end
  O -->|critical first| S[(Server)]
  C <-->|level-aware reads| S
```

## 1. Sensing

* **Active probes.** `GET /pulse/ping` every 2 s on a healthy link and every 1 s
  once risk rises. Each probe yields an RTT or a timeout (2.5 s).
* **Passive samples.** Every small response the app fetches through WebPulse is
  also an RTT sample, so busy apps need fewer probes.
* **Location (optional).** `navigator.geolocation` fixes (or injected fixes) feed
  Dead-Zone Memory. Nothing leaves the device.

## 2. Features (`src/sdk/features.ts`)

Per sample, over a 60 s window:

| Feature | Why it matters |
|---|---|
| `log2(rttFast / baseline)` | how far latency has moved from this link's normal |
| RTT slope (ms/s, least squares over the last 8 filtered samples) | fading links get slower before they die |
| jitter / baseline | unstable radio conditions |
| probe loss (last 10) | packets start to disappear before the link does |
| consecutive timeouts | the link is effectively gone |
| fast-vs-slow EWMA gap | a recent change, not a slow drift |

RTTs pass through a **median-of-3 filter** first: one slow probe on a noisy
link is not a trend, two in a row are. This cut false alarms on lossy 4G from
24/hour to ~0 without hurting recall.

## 3. Model (`src/sdk/model.ts`, `bench/train.ts`)

A logistic regression predicts *"the link drops within the next 15 s"*.

* **Training data:** ~70 000 probe samples from 400 procedurally generated
  300-second traces (fading drops with 0–22 s of warning, sudden drops, false
  alarms that recover, noisy and clean baselines). See `bench/sim.ts`.
* **Fitting:** Newton's method (IRLS) with L2 regularisation, in plain TypeScript.
* **Threshold tuning:** the amber/red thresholds are chosen on a separate
  synthetic validation set by maximising *recall − 4 × (share of healthy time
  spent warning)*.
* **Evaluation:** the five named scenarios are never used for training. Results
  are in `bench/results/model.json` and on the `/results` page.

## 4. Dead-Zone Memory (`src/sdk/deadzones.ts`)

Trend detection cannot see a drop that gives no warning (a lift door, a tunnel
mouth). But people repeat their routes. WebPulse stores, per geohash-7 cell
(~150 m), how often the device passed through and how often the link died there.
When the link dies it records the position of the **last good probe**, not the
moment of detection, so the same tunnel maps to the same cell every day.

Given position, speed and heading, it projects 0–30 s ahead and scores each cell
by `(drops + 0.5) / (visits + 1)` weighted by proximity. Its score is calibrated
onto the trend model's thresholds and the forecast uses `max(trend, memory)`.

## 5. Forecaster (`src/sdk/forecaster.ts`)

* Levels: `green`, `amber` (drop likely), `red` (drop imminent), `offline`
  (2 consecutive probe timeouts).
* Hysteresis: a level rises immediately but only falls after 6 s of lower risk,
  so the app does not flap. Leaving `offline` is immediate on the first good probe.
* ETA: from the RTT slope (time to reach the timeout RTT) or from the memory
  projection.

## 6. Policy engine (`src/sdk/pulse.ts`)

| Level | Reads | Writes | Other |
|---|---|---|---|
| green | network, 8 s timeout, cache fallback | send everything incl. background | full-quality uploads |
| **amber** (on entry) | network, 4 s timeout | **flush all pending critical + normal writes now** | **prefetch next screens**, defer analytics, gzip JSON, downscale photos |
| red | **cache-first**, revalidate in background | critical only | compute on device |
| offline | cache only | queue (IndexedDB) | — |
| back online | — | drain by priority with idempotency keys | periodic sync catches up immediately |

**Periodic sync** (`src/sdk/scheduler.ts`, `pulse.every()`): 15 s when green; one
immediate run when a drop is first predicted (a fresh copy before the link
dies), then 30 s while amber; paused when red or offline; immediate catch-up
when the link recovers. Reactive mode only pauses when offline.

**Media** (`pulse.mediaQuality()`, `pulse.getBlob()`): the app asks for HD
images (55 KB map) on a healthy link and light ones (1 KB) when a drop is near.
Light copies for the next orders are prefetched in the amber window and served
from Cache Storage when offline or red.

**Compression:** when not green, JSON bodies of 1 KB or more are gzip-compressed
in the browser (`CompressionStream`) with `Content-Encoding: gzip`; in the demo
this hits the ~3 KB GPS trail sent with every "delivered" update.

`reactive` mode keeps the outbox and cache but ignores the forecast; it is the
"good offline-first app" control in the benchmarks.

## 7. Durable outbox (`src/sdk/outbox.ts`)

* Persisted in IndexedDB, survives reloads and crashes.
* Ordered by priority (`critical` > `normal` > `background`), then age.
* Every item carries an `Idempotency-Key`. The server stores the first response
  per key and replays it, so a write whose response was lost is never applied
  twice (no double charges).
* Exponential back-off with jitter; `force` ignores it for the pre-drop flush.

## 8. Server and network emulation (`server/`)

`server/chaos.ts` emulates a network **per session**: every `/api` and `/pulse`
request is delayed by RTT ± jitter, throttled by bandwidth, hit by
retransmission delays at the scenario's loss rate, and *held* during outages
(the client times out exactly as on a dead radio). On a lossy link, a write can
be applied while its response is lost, which is what produces duplicate
payments in apps without idempotency keys.

## 9. Benchmark lab (`bench/run.ts`)

Three isolated headless Chromium contexts run the same scripted rider
(`src/app/autopilot.ts`) at the same time against the same emulated network:

* **Standard:** plain `fetch`, waits for every response, shows errors; the rider
  retries up to 3 times like a person would.
* **Offline-first:** WebPulse in `reactive` mode.
* **WebPulse:** `predictive` mode.

What the rider saw comes from the app; what really happened comes from the
server (`/lab/truth`). Lost actions = actions the rider performed that never
reached the server.
