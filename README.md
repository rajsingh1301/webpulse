# WebPulse

**Network weather for web apps.** WebPulse predicts a connectivity drop seconds before it happens, then acts first: it syncs what matters, saves the next screens, shrinks uploads and switches to offline mode, so the drop is a non-event for the user.

> SpectoV National Hackathon 2026 · Track 2: Web Development · **04SNH-WD-04 WebPulse (Predictive Network-Aware Application)**

**Live demo: [webpulse-8tdn.onrender.com](https://webpulse-8tdn.onrender.com)**. Open [Compare](https://webpulse-8tdn.onrender.com/compare) and press **Run** to watch the three apps side by side (80 s). The free host sleeps when idle, so the first visit may take about a minute.

<!-- RESULTS:START -->
## Results

Same scripted rider, same emulated network, three builds of the app, run automatically in headless Chromium (`npm run bench`, 2 runs per scenario, averaged):

| Across 5 scenarios | Standard app | Offline-first | **WebPulse** |
|---|---:|---:|---:|
| Orders completed | 32 | 39 | **40** |
| Errors shown to the rider | 2 | 4 | **0** |
| Time stuck on spinners | 143.8 s | 57.1 s | **26.9 s** |
| Data over the link (up + down) | 11,722 KB | 14,229 KB | **7,719 KB** |
| Lost actions / duplicate payments | 0 / 0.5 | 0 / 0 | **0 / 0** |

* **Warning before the drop (average of runs):** 15.8 s in the metro tunnel, 12.1 s when leaving Wi-Fi.
* **Payments:** in one run the standard app charged a customer twice after a retry; WebPulse and offline-first never did (idempotency keys).
* **Dead-Zone Memory:** on a daily commute whose tunnel gives ~3 s of warning, WebPulse warned 1.0 s ahead on day 1 and **27.8 s ahead from day 2**.
* **Predictor on held-out scenarios:** 84% of warnings were followed by a real drop; 56% of drops got ≥3 s of warning (the misses are drops with little or no fade, like a lift door or a sudden cut, which Dead-Zone Memory covers from the second visit).

Full per-scenario tables: [bench/results/latest.md](bench/results/latest.md) · live: `/results` page.

![Inside the metro tunnel: the standard app is stuck uploading, offline-first cannot load, WebPulse keeps working from saved screens](docs/screenshots/compare-tunnel.png)
<!-- RESULTS:END -->

## The problem

In India, the network drops many times a day: metro tunnels, lifts, basements, trains, weak rural 4G, walking out of office Wi-Fi. Today's web apps notice only **after** a request has already failed: the spinner hangs, the payment is stuck, the form is lost, the user taps "retry" and gets charged twice.

The people hit hardest are the ones whose work happens on the move: delivery riders, field agents, ASHA workers, sales reps. So the demo app is a food-delivery rider's day.

## What WebPulse does

| | |
|---|---|
| 📈 **Trend forecaster** | A small logistic model reads latency level, slope, jitter and probe loss every 1–2 s and outputs a drop risk with an ETA. Trained on 400 generated network traces, evaluated on 5 scenarios it never saw. |
| 📍 **Dead-Zone Memory** | Learns where the connection dies (geohash cells, stored only on the device) and warns **~30 s before the tunnel**, even when the signal gives no hint. |
| ⚡ **Pre-drop flush** | The moment a drop is predicted, pending writes are sent critical-first, with idempotency keys so a retry can never charge twice. |
| 🗂 **Predictive prefetch** | Screens the user is likely to open next are saved while the link still works. |
| 🗜 **Adaptive payloads** | On a fading link, photos are downscaled and JSON is gzip-compressed in the browser; analytics wait for a healthy network. |
| 🔄 **Adaptive sync** | Background refresh runs every 15 s when healthy, syncs once right before a predicted drop, slows to every 30 s on a weak link, pauses when the drop is imminent and catches up the moment the link returns. |
| 🖼 **Network-aware media** | Maps load in HD (55 KB) when healthy and as a light version (1 KB) when a drop is near; light copies of the next orders' maps are saved before the drop. |
| 🧠 **Compute placement** | Work that normally runs on the server moves on-device when the network is at risk. |
| 💾 **Durable outbox** | Writes persist in IndexedDB, survive reloads, and drain by priority when the link returns. |

All of it is a **zero-dependency TypeScript SDK, under 9 KB gzipped**.

## Try it

Requires Node.js ≥ 22.6 (the server and scripts run TypeScript directly via Node's built-in type stripping). Always use the `npm run …` scripts: they pass the flag that older Node 22 versions need.

```bash
git clone https://github.com/rajsingh1301/webpulse.git
cd webpulse
npm install
npm run build
npm start
```

Then open:

* **http://localhost:8080/compare**: the live comparison. Pick a scenario, press **Run**: three copies of the rider app (standard, offline-first, WebPulse) do the same deliveries on the same emulated network, side by side, with a live scoreboard.
* **http://localhost:8080/app**: the rider app on its own. The highlighted order and the step tracker show what to do next; the forecast panel explains every decision; the Network Lab replays scenarios, turns the network off, or applies your own latency / speed / loss (with input checks).
* **http://localhost:8080/results**: benchmark results and predictor quality.

For the **Dead-Zone Memory** demo, choose *Daily metro commute* on the Compare page and run it two or three times: day 1 gets almost no warning, day 2 onwards gets ~30 s.

### Deploy

The server keeps each visitor's emulated network in memory, so it needs one long-running Node.js process, not serverless functions. `render.yaml` sets this up on [Render](https://render.com): **New → Blueprint →** pick this repository. It builds with `npm ci && npm run build`, starts with `npm start` (Node 22, `PORT` from the host), and redeploys on every push to `main`. The free plan sleeps after 15 minutes without traffic, so the first visit after that takes about a minute; the paid "starter" plan stays awake. Idle sessions are dropped after 2 hours.

### Record a real network on your phone

The built-in situations are emulated. To replay a real one:

1. Open `/record` on your phone: on the deployed site, or on your computer's server over the same Wi-Fi (`http://<your-computer's-IP>:8080/record`). The deployed (HTTPS) site can also keep the screen awake.
2. Press **Start recording**, then take a metro ride, a lift or a basement walk with the page open and the screen on. Once a second the page times a tiny request to a public connectivity-check URL; failed checks are kept as drops. Location is optional.
3. Press **Stop**, then **Download recording**, and copy the file to your computer.
4. Import it, optionally cutting out the interesting part:

   ```bash
   npm run import-trace -- ~/Downloads/webpulse-trace-….json --name "Metro, Blue Line" --from 120 --to 200
   npm run build
   ```

It then appears as *Recorded: …* on the Compare page and in the Network Lab. `npm run train` also tests the model on it, and `BENCH_SCENARIOS=rec-… npm run bench` benchmarks it. Latency and drops are measured; bandwidth is estimated from latency (the scenario records this). The raw recording is kept in `bench/traces/`.

## How it maps to the challenge

| The challenge asks for | Where it is |
|---|---|
| Network monitoring | heartbeat probes + passive request timing (`src/sdk/pulse.ts`), live HUD |
| Connectivity prediction | logistic risk model + Dead-Zone Memory → level, ETA, reasons (`forecaster.ts`) |
| Resource loading | prefetch of next screens and map images before the drop; offline app shell (`sw.ts`) |
| API calls | level-aware timeouts, cache-first when imminent, critical-first queue, analytics deferred |
| Synchronization frequency | forecast-driven scheduler (`scheduler.ts`) |
| Media quality | photos downscaled and maps served light when at risk (`prepareImage`, `mediaQuality`, `getBlob`) |
| Data compression | gzip of JSON bodies ≥ 1 KB (e.g. the GPS trail sent on delivery) when at risk |
| Caching | Cache Storage for JSON and images, saved copies served offline |
| Computation location | `compute()` runs on the server when healthy, on the device when not |
| Offline capability | IndexedDB outbox with idempotency keys, cached screens, service worker |
| Measurable improvement | `npm run bench` and the `/compare` page, with server-side truth |

## Use the SDK

```ts
import { createWebPulse } from 'webpulse'; // src/sdk (bundled to dist/webpulse.js)

const pulse = createWebPulse({ mode: 'predictive', location: 'browser' });
await pulse.start();

// Tell WebPulse what the user is likely to need next; it is saved when a drop is predicted.
pulse.onPrefetch(() => ['/api/orders', ...nextOrders.map((o) => `/api/orders/${o.id}`)]);

// Keep the next screen or two saved at all times while healthy, so even a drop with no warning finds them.
pulse.keepReady(() => nextOrders.slice(0, 2).map((o) => `/api/orders/${o.id}`), { everyMs: 60_000 });

// Level-aware read: network when healthy, cache-first when a drop is imminent, cache when offline.
const { data, source } = await pulse.get('/api/orders/42');

// Durable, prioritised, idempotent write: the UI can move on immediately.
const { synced } = await pulse.send('POST', '/api/payments', payment, { priority: 'critical' });

// Shrinks the photo only when the network is at risk.
const photo = await pulse.prepareImage(blob);

// Periodic sync whose rate follows the forecast (15 s healthy, 30 s at risk, paused when imminent/offline).
pulse.every('new orders', refreshOrders, { healthy: 15_000, atRisk: 30_000 });

// Media quality for the current forecast, and level-aware binary fetch with offline copies.
const map = await pulse.getBlob(`/api/orders/42/map?q=${pulse.mediaQuality() === 'high' ? 'hd' : 'lite'}`);

// Server when healthy, device when not.
const { value } = await pulse.compute('earnings', { remote: fetchSummary, local: sumLocally });

// Live state for your UI (works with React's useSyncExternalStore).
pulse.subscribe(() => render(pulse.getState())); // level, risk, ETA, reasons, queue, ledger…
```

React: `const useNetworkForecast = createReactHook(React)` → `const { level, forecast } = useNetworkForecast(pulse)`.

## How it works

```mermaid
flowchart LR
  A[Heartbeat probes + real requests] --> B[Features: RTT level, slope,<br/>jitter, loss, timeouts]
  B --> C[Logistic risk model]
  G[GPS] --> D[Dead-Zone Memory]
  C --> E[Forecaster: level + ETA<br/>with hysteresis]
  D --> E
  E --> F{Policy engine}
  F --> F1[Flush critical writes]
  F --> F2[Prefetch next screens]
  F --> F3[Compress / downscale]
  F --> F4[Cache-first reads]
  F --> F5[On-device compute]
  F --> F6[Adapt sync rate]
```

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · presentation: [docs/WebPulse-SNH26.pptx](docs/WebPulse-SNH26.pptx) · demo script: [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

## How we measured

`npm run bench` starts the real server and three isolated headless Chromium contexts that run **the same scripted rider** (same taps, same think time, same "retry up to 3 times" patience) at the same time, on the same network scenario:

* **Standard:** how most apps work: plain `fetch`, every action waits for the server, errors are shown.
* **Offline-first:** a good PWA: durable queue + cache, but it only reacts after failures (WebPulse in `reactive` mode).
* **WebPulse:** the same plus prediction (`predictive` mode).

The network is emulated per session on the server (`server/chaos.ts`): RTT and jitter, bandwidth, packet-loss retransmissions, outages that hold requests until the client times out, and lost responses after a write was applied. What the rider saw comes from the app; what really happened comes from the server.

The predictor is trained (`npm run train`) on generated traces only, and evaluated on the five named scenarios.

**Limitations, honestly:** the scenarios are emulated, modelled on typical patterns rather than recorded from real phones; a drop with no warning at a new place cannot be predicted (Dead-Zone Memory covers it from the second visit); results come from one machine. A field pilot with real riders is the next step.

## Project structure

```
src/sdk/        WebPulse SDK (zero dependencies)
  features.ts     RTT features with median filtering
  model.ts        logistic risk model     weights.ts  trained weights
  forecaster.ts   trend + memory → level, ETA, hysteresis
  deadzones.ts    Dead-Zone Memory (geohash)
  outbox.ts       durable priority queue with idempotency keys
  scheduler.ts    periodic sync whose rate follows the forecast
  cache.ts        JSON response cache (Cache Storage)
  pulse.ts        runtime: probes, policy engine, reads/writes/compute
  react.ts        React hook adapter
src/app/        demo rider app, HUD, Compare and Results pages
src/sw/         app-shell service worker
src/shared/     network scenarios and shared types
server/         demo API, idempotency, per-session network emulator
bench/          simulator, model trainer, end-to-end benchmark, results
test/           unit + integration tests (node:test)
```

## Scripts

| Command | What it does |
|---|---|
| `npm run build` | bundle the app, service worker and SDK with esbuild |
| `npm start` | start the server on port 8080 (`PORT=3000 npm start` to change) |
| `npm test` | unit and integration tests, including the SDK running against the real server |
| `npm run typecheck` | strict TypeScript checks for browser, worker and Node code |
| `npm run train` | train the risk model and evaluate it on held-out scenarios |
| `npm run import-trace -- <file> --name "…"` | turn a phone recording from `/record` into a replayable situation |
| `npm run bench` | end-to-end benchmark (≈25 min for 2 runs; run `npx playwright install chromium` once first) |

## Tech stack

TypeScript (strict), browser APIs only in the SDK (Fetch, AbortController, IndexedDB, Cache Storage, CompressionStream, OffscreenCanvas, Geolocation, Service Worker), Node.js `http` for the server, esbuild for bundling, Playwright + Chromium for the benchmark. No runtime dependencies.

## License

MIT
