<h1 align="center">WebPulse</h1>

<p align="center">
  <b>Your web app knows the network will drop, about 15 seconds before your users do.</b><br>
  Then it acts first: sends what matters, saves the next screens, and goes offline in time.
</p>

<p align="center">
  <a href="https://webpulse-8tdn.onrender.com"><b>Live demo</b></a> &nbsp;·&nbsp;
  <a href="https://webpulse-8tdn.onrender.com/compare">Watch three apps race</a> &nbsp;·&nbsp;
  <a href="https://webpulse-8tdn.onrender.com/results">Results</a> &nbsp;·&nbsp;
  <a href="#use-the-sdk">Use the SDK</a> &nbsp;·&nbsp;
  <a href="docs/ARCHITECTURE.md">Architecture</a>
</p>

<p align="center">
  <a href="https://webpulse-8tdn.onrender.com"><img alt="Live demo" src="https://img.shields.io/badge/demo-live-1f9d68?style=flat-square"></a>
  <img alt="SDK size" src="https://img.shields.io/badge/SDK-under%209%20KB%20gzipped-14171c?style=flat-square">
  <img alt="Dependencies" src="https://img.shields.io/badge/SDK%20dependencies-0-14171c?style=flat-square">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-2563eb?style=flat-square">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-14171c?style=flat-square"></a>
</p>

<p align="center">
  <a href="https://webpulse-8tdn.onrender.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/hero-dark.png">
      <img alt="WebPulse: a signal-quality chart of a metro ride. WebPulse warns 15.8 seconds before the network is lost for 20 seconds." src="docs/screenshots/hero-light.png" width="100%">
    </picture>
  </a>
</p>

<p align="center"><sub>SpectoV National Hackathon 2026 · Track 2, Web Development · <b>04SNH-WD-04 WebPulse: Predictive Network-Aware Application</b></sub></p>

---

## Apps find out too late

In India the signal drops many times a day: metro tunnels, lifts, basements, crowded markets, the walk out of office Wi-Fi. A web app only notices **after** a request has failed. By then the spinner is stuck, the payment hangs, the photo is lost, and a "retry" can charge the customer twice.

The people hit hardest work on the move, so the demo is a **food-delivery rider's shift**: pick up, deliver with a proof photo, collect cash or UPI.

WebPulse turns the network from a surprise into a forecast.

## See it in 80 seconds

The same scripted rider does the same deliveries in **three versions of the app at once**, on the same failing network. Open **[Compare](https://webpulse-8tdn.onrender.com/compare)** and press **Run**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/compare-dark.png">
  <img alt="Compare page during the tunnel outage: WebPulse warned 15 seconds earlier; the standard app is stuck uploading a photo, WebPulse keeps working from what it saved." src="docs/screenshots/compare-light.png" width="100%">
</picture>

<sub>Inside the tunnel. The dashed line is where WebPulse warned. The standard app is stuck on "Uploading photo…"; WebPulse already sent the work and saved the next screens. The phones' signal bars follow the network.</sub>

<!-- RESULTS:START -->
## Results

An automated benchmark (`npm run bench`) runs the same rider in all three versions across 5 network situations, 2 runs each. What the rider saw comes from the app; what really happened is checked on the server.

| Across 5 situations | Standard app | Offline-first | **WebPulse** |
|---|---:|---:|---:|
| Orders completed | 32 | 39 | **40** |
| Errors shown to the rider | 2 | 4 | **0** |
| Time stuck on spinners | 143.8 s | 57.1 s | **26.9 s** |
| Data sent and received | 11,722 KB | 14,229 KB | **7,719 KB** |
| Lost actions / double charges | 0 / 0.5 | 0 / 0 | **0 / 0** |

- **5× less waiting, 25% more orders, zero errors, 34% less data** than a standard app.
- **Warns 15.8 s before** the metro-tunnel drop, and 12.1 s when leaving Wi-Fi.
- **Learns your route.** On a daily commute whose tunnel gives ~3 s of warning: 1 s on day 1, **28 s from day 2**.
- **Never charges twice.** In one run the standard app charged a customer twice after a retry.
- **Honest accuracy.** On networks the model never saw, 84% of its warnings were right and 56% of drops got 3 s or more of warning. The misses are drops with no fade at all (a lift door), which no latency model can see; *keepReady* and Dead-Zone Memory cover them.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/results-dark.png">
  <img alt="Results page: 5x less waiting, 25% more orders, zero errors, 34% less data; warning time per situation; warning growing from 1 s to 28 s on a daily commute." src="docs/screenshots/results-light.png" width="100%">
</picture>

Per-situation tables: [bench/results/latest.md](bench/results/latest.md) · live: [/results](https://webpulse-8tdn.onrender.com/results)
<!-- RESULTS:END -->

## How it works

| | | |
|---|---|---|
| **1 · Listen** | A tiny heartbeat every 1–2 s, plus the timing of real requests: latency, its trend, jitter, lost checks. | `features.ts` |
| **2 · Predict** | A small logistic model gives the chance of a drop in the next 15 s, with an ETA and a reason. **Dead-Zone Memory** remembers where the signal died before and warns as you approach. | `model.ts` `forecaster.ts` `deadzones.ts` |
| **3 · Prepare** | Before the drop: flush pending work critical-first, save the next screens, shrink uploads, slow background sync, switch reads to saved copies. After it: sync everything, once, in order. | `pulse.ts` |

```mermaid
flowchart LR
  A[Heartbeat + real requests] --> B[Latency, trend, jitter, loss]
  B --> C[Risk model]
  G[GPS, optional] --> D[Dead-Zone Memory]
  C --> E[Forecast: healthy · drop likely · imminent · offline]
  D --> E
  E --> F{Before the drop}
  F --> F1[Send critical work]
  F --> F2[Save next screens]
  F --> F3[Shrink photos and JSON]
  F --> F4[Read saved copies]
  F --> F5[Compute on the phone]
  F --> F6[Slow down sync]
```

### Every part of the challenge, covered

| The challenge asks to adapt | WebPulse | Code |
|---|---|---|
| Resource loading | Saves the next screens and light maps before a predicted drop; keeps the next two always ready | `onPrefetch`, `keepReady` |
| API calls | Level-aware timeouts, saved copies when the drop is imminent, critical-first queue | `get`, `send` |
| Synchronization frequency | 15 s when healthy, one sync right before the drop, 30 s at risk, paused when imminent | `every` |
| Media quality | Photos downscaled and maps served light (1 KB instead of 55 KB) when at risk | `prepareImage`, `mediaQuality` |
| Data compression | JSON bodies gzip-compressed in the browser when at risk | `send` |
| Caching | Cache Storage for JSON and images, plus an offline app shell | `cache.ts`, `sw.ts` |
| Computation location | On the server when healthy, on the phone when not | `compute` |
| Offline capability | Durable IndexedDB outbox with idempotency keys, drained in order on recovery | `outbox.ts` |
| Measurable improvement | Live side-by-side comparison and an automated benchmark with server-side truth | `/compare`, `npm run bench` |

## Use the SDK

```ts
import { createWebPulse } from './webpulse.js'; // copy dist/webpulse.js (or src/sdk) into your app

const pulse = createWebPulse({ mode: 'predictive', location: 'browser' });
await pulse.start();

// What the user will need next: saved the moment a drop is predicted.
pulse.onPrefetch(() => ['/api/orders', ...next.map((o) => `/api/orders/${o.id}`)]);

// The next screen or two, kept saved at all times, for drops that give no warning.
pulse.keepReady(() => next.slice(0, 2).map((o) => `/api/orders/${o.id}`));

// Network when healthy, saved copy when the drop is imminent or the phone is offline.
const { data, source } = await pulse.get('/api/orders/42');

// Durable, prioritised, idempotent write: the UI can move on right away.
const { synced } = await pulse.send('POST', '/api/payments', payment, { priority: 'critical' });

// Smaller photo only when the network is at risk; sync rate that follows the forecast.
const photo = await pulse.prepareImage(blob);
pulse.every('new orders', refreshOrders, { healthy: 15_000, atRisk: 30_000 });

// Server when healthy, phone when not.
const { value } = await pulse.compute('earnings', { remote: fetchSummary, local: sumLocally });

// Live forecast for your UI: level, risk, ETA, reasons, queue, what it did.
pulse.subscribe(() => render(pulse.getState()));
```

React: `const useNetworkForecast = createReactHook(React)`, then `const { level, forecast } = useNetworkForecast(pulse)`.

> [!IMPORTANT]
> **Your server needs three small things:** a fast `GET /pulse/ping` route (the heartbeat), support for the `Idempotency-Key` header (so a retried payment is never applied twice), and accepting gzip request bodies (`Content-Encoding: gzip`). Only calls made through `pulse.get` and `pulse.send` are protected.

## Try the demo app

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/app-dark.png">
  <img alt="Rider app page: the phone shows 'Drop likely' while the Network Lab plays the Metro tunnel; the forecast panel explains the prediction." src="docs/screenshots/app-light.png" width="100%">
</picture>

The **[rider app](https://webpulse-8tdn.onrender.com/app)** comes with a **Network Lab**: replay a situation (metro tunnel, rural 4G, lift, crowded market…), switch the network off, or set your own latency, speed and loss, then use the app and watch the forecast panel explain every decision.

## Run it yourself

Needs **Node.js ≥ 22.6** (TypeScript runs directly through Node's type stripping).

```bash
git clone https://github.com/rajsingh1301/webpulse.git
cd webpulse
npm install
npm run build
npm start          # http://localhost:8080
```

`/` overview · `/compare` three apps side by side · `/app` rider app + Network Lab · `/results` benchmark · `/record` record a real network.

For **Dead-Zone Memory**, pick *Daily metro commute* on Compare and run it two or three times: day 1 gets almost no warning, day 2 onwards about 30 s.

### Record a real network

The built-in situations are emulated. To replay a real one, open **[/record](https://webpulse-8tdn.onrender.com/record)** on your phone, press **Start**, take a metro ride or a lift with the screen on, then **Download**. On your computer:

```bash
npm run import-trace -- ~/Downloads/webpulse-trace-….json --name "Metro, Blue Line" --from 120 --to 200
npm run build
```

It appears as *Recorded: …* on Compare and in the Network Lab; `npm run train` also tests the model on it. Latency and drops are measured on the phone; bandwidth is estimated from latency, and the scenario says so.

### Deploy

The server keeps each visitor's emulated network in memory, so it needs **one long-running Node.js process**, not serverless functions. [`render.yaml`](render.yaml) sets this up on Render: **New → Blueprint →** this repository. Every push to `main` redeploys.

> [!NOTE]
> The live demo runs on Render's free plan, which sleeps after 15 minutes without visitors. The first visit after that takes about a minute.

## How we measured

The benchmark starts the real server and three isolated headless Chromium tabs that run **the same scripted rider** (same taps, same pauses, same "retry up to 3 times" patience), at the same moment, on the same network:

- **Standard app:** plain `fetch`, every action waits for the server, errors are shown.
- **Offline-first app:** a good PWA with the same durable queue and cache, but it only reacts after a failure (WebPulse in `reactive` mode). It also gets *keepReady*, so the gap to WebPulse is prediction alone.
- **WebPulse:** the same, plus prediction (`predictive` mode).

The network is emulated per session on the server: latency and jitter, bandwidth, packet loss with retransmissions, outages that hold requests until the client times out, and responses lost after a write was applied. The model is trained only on 400 generated traces and tested on the five named situations, which it never saw.

**Limitations, honestly.** The built-in situations are emulated, modelled on typical patterns; real recordings can be added with `/record`. A drop with no warning at a new place cannot be predicted, only softened. Results come from one machine, 2 runs per situation, and individual runs vary. A pilot with real riders is the next step.

<details>
<summary><b>Project structure</b></summary>

```
src/sdk/        the SDK (browser only, zero dependencies)
  pulse.ts        runtime: heartbeat, policy engine, get / send / keepReady / every / compute
  features.ts     latency features with median filtering
  model.ts        logistic risk model      weights.ts  trained weights (generated)
  forecaster.ts   trend + memory → level, ETA, reasons, hysteresis
  deadzones.ts    Dead-Zone Memory (geohash cells, on the device only)
  outbox.ts       durable priority queue with idempotency keys
  scheduler.ts    periodic sync whose rate follows the forecast
  cache.ts        JSON and image cache (Cache Storage)
  react.ts        React hook adapter
src/app/        demo site: rider app, forecast panel, Compare, Results, recorder, theme
src/sw/         offline app shell (service worker)
src/shared/     network situations, recorded traces, shared types
server/         demo API, idempotency, per-session network emulator
bench/          simulator, model trainer, benchmark, trace importer, results
test/           unit and integration tests (node:test)
docs/           architecture, demo script, submission text, screenshots
```
</details>

<details>
<summary><b>Scripts</b></summary>

| Command | What it does |
|---|---|
| `npm run build` | bundle the site, service worker and SDK with esbuild |
| `npm start` | start the server on port 8080 (`PORT=3000 npm start` to change it) |
| `npm run check` | strict typecheck, all tests, build |
| `npm test` | unit and integration tests, including the SDK against the real server |
| `npm run train` | train the risk model and test it on situations it never saw |
| `npm run bench` | end-to-end benchmark (~35 min for 2 runs; `npx playwright install chromium` once first) |
| `npm run import-trace -- <file> --name "…"` | turn a phone recording into a replayable situation |
</details>

## Built with

**TypeScript** (strict) · **browser APIs only in the SDK**: Fetch, AbortController, IndexedDB, Cache Storage, CompressionStream, OffscreenCanvas, Geolocation, Service Worker · **Node.js `http`** for the server · **esbuild** · **Playwright** for the benchmark. The SDK and the server have no runtime dependencies; the demo site uses [Motion](https://motion.dev) for one navigation animation.

## License

[MIT](LICENSE) © Mayank Raj
