# WebPulse: project context

Read this first. It explains what this project is, why it is built the way it is, where everything lives, and what is still left to do. Keep it up to date when something important changes.

## 1. What this is

**WebPulse** predicts that a web app's network connection is about to drop (seconds ahead) and changes how the app behaves *before* the drop: it sends important data now, saves the next screens, shrinks uploads, slows background sync and switches to offline mode.

It is made of:

* a **zero-dependency TypeScript SDK** (`src/sdk`, ~8 KB gzipped) that any web app can use;
* a **demo app**: a food-delivery rider's day (orders, pick-up, proof photo, cash/UPI payment), built in three versions to compare;
* a **Node.js server** that serves the demo API and **emulates bad networks per session**;
* a **benchmark lab** (Playwright + headless Chromium) and a **model trainer** that prove the improvement with numbers.

## 2. Hackathon

* **Event:** SpectoV National Hackathon 2026 (SNH'26), site: https://snh.hiringspectov.com
* **Track:** Track 2, Web Development
* **Problem statement:** **04SNH-WD-04: WebPulse (Predictive Network-Aware Application)**
* **Entry:** individual. Participant: Mayank Raj (GitHub `rajsingh1301`)
* **Repo:** https://github.com/rajsingh1301/webpulse (local copy: `~/developer/webpulse`)
* **Submission needs:** PPT (Google Drive link, SNH format), GitHub repo, demo video (max 5 min), written project details.
* **Rules that matter:** original work only, no plagiarism; AI tools are allowed but **significant third-party tools must be disclosed** and the participant must be able to explain the implementation.

### What the problem statement asks for, and where it is

| Asked for | Where it is in WebPulse |
|---|---|
| Network monitoring | heartbeat probes every 1–2 s + timing of real requests (`src/sdk/pulse.ts`), live panel (`src/app/hud.ts`) |
| Connectivity prediction ("degradation likely within 15 s") | logistic risk model + Dead-Zone Memory → level, ETA and reasons (`forecaster.ts`, `model.ts`, `deadzones.ts`) |
| Resource loading | prefetch next screens + light map images when a drop is predicted; offline app shell (`src/sw/sw.ts`) |
| API calls | level-aware timeouts, cache-first when the drop is imminent, critical-first write queue, analytics deferred |
| Synchronization frequency | forecast-driven scheduler (`scheduler.ts`, `pulse.every()`) |
| Media quality | proof photos downscaled, maps served HD or light by level (`prepareImage`, `mediaQuality`, `getBlob`) |
| Data compression | gzip of JSON bodies ≥ 1 KB when at risk (e.g. GPS trail sent with "delivered") |
| Caching | Cache Storage for JSON and images; saved copies served offline |
| Computation location | `pulse.compute()`: server when healthy, phone when at risk/offline |
| Offline capability | durable IndexedDB outbox with idempotency keys, cached screens, service worker |
| Measurable improvement under simulated degradation | `npm run bench`, `/compare` page, `/results` page, with server-side truth |

## 3. How it works (short)

1. **Sense:** `GET /pulse/ping` every 2 s when healthy, every 1 s once risk rises (300 ms right after a failed probe). Timeout 2.5 s. Small real responses also count as samples.
2. **Features** (`features.ts`): median-of-3 filtered RTT → fast/slow EWMA, healthy baseline (20th percentile over 60 s), RTT slope (least squares, last 8), jitter, probe loss (last 10), consecutive timeouts.
3. **Model** (`model.ts`, `weights.ts`): logistic regression over 6 normalised features = probability the link drops within 15 s. Needs ≥ 6 samples before it says anything.
4. **Dead-Zone Memory** (`deadzones.ts`): per geohash-7 cell (~150 m) counts visits and drops; projects position 0–30 s ahead using speed/heading. Records the drop at the position of the **last good probe**. Stored only on the device (localStorage). Its score is calibrated onto the model's thresholds; final risk = `max(trend, memory)`.
5. **Forecaster** (`forecaster.ts`): levels `green` (healthy) / `amber` (drop likely) / `red` (drop imminent) / `offline` (2 probe timeouts in a row). Thresholds tuned by the trainer: **amber 0.225, red 0.475**. Rises immediately, falls only after **6 s** of lower risk (no flapping). Trend ETA capped at 15 s (8 s when red).
6. **Policy engine** (`pulse.ts`):
   * entering **amber**: flush pending critical + normal writes, prefetch screens and light maps, run periodic sync once then slow to 30 s, hold analytics, gzip JSON, downscale photos, light media;
   * **red**: cache-first reads, critical writes only, periodic sync paused, compute on device;
   * **offline**: everything queued in IndexedDB, reads from cache;
   * **recovery**: drain by priority with idempotency keys; sync catches up immediately.
7. **Modes:** `predictive` (WebPulse), `reactive` (same queue + cache, no prediction = "good offline-first app"), and the demo's `baseline` (plain fetch, no SDK = "standard app").

## 4. Repository map

```
src/sdk/          the SDK (browser, zero dependencies)
  pulse.ts          main runtime: probes, policy engine, get/send/getBlob/prefetch/every/compute/prepareImage
  features.ts       RTT features (median filter, EWMA, slope, jitter, loss)
  model.ts          logistic model + feature vector; weights.ts = trained weights + thresholds (generated)
  forecaster.ts     trend + memory → level, ETA, reasons, hysteresis
  deadzones.ts      Dead-Zone Memory; geo.ts = geohash + projection
  outbox.ts         durable priority write queue (idempotency keys, back-off)
  scheduler.ts      periodic sync whose rate follows the forecast
  cache.ts          JSON + blob cache (Cache Storage, memory fallback); store.ts = IndexedDB / localStorage helpers
  react.ts          createReactHook(React) → useNetworkForecast
  index.ts          public exports
src/app/          demo UI (vanilla TypeScript + DOM, no framework)
  main.ts           rider app bootstrap: picks mode, Network Lab panel (scenarios, network toggle, custom-network form), embed protocol
  rider.ts          rider app screens: orders, step tracker, map, cash-payment form, loading/error/empty states, metrics
  api.ts            BaselineApi (plain fetch) and PulseApi (WebPulse) behind one interface
  autopilot.ts      scripted rider used by Compare and the benchmark (same taps in every mode)
  hud.ts            forecast panel ("network weather") with explanations and action log
  compare.ts        /compare page: three apps side by side, live scoreboard, phone tabs
  results.ts        /results page: benchmark charts
  photo.ts          simulated camera (~300 KB JPEG)
  styles.css        all styles
src/sw/sw.ts      app-shell service worker (network-first, cache fallback)
src/shared/       scenarios.ts (network traces + simulated GPS route), types.ts, bench-types.ts, metrics.ts
server/           index.ts (API, lab routes, static files, idempotency), chaos.ts (per-session network emulator),
                  data.ts (per-session demo data + truth), map.ts (HD/light SVG maps)
bench/            sim.ts (offline probe simulator), train.ts (model training + held-out eval),
                  run.ts (end-to-end Playwright benchmark), report.ts (markdown report), results/ (committed results)
test/             node:test unit + integration tests (34), incl. the SDK running against the real server
docs/             ARCHITECTURE.md, SUBMISSION.md (form text), DEMO_SCRIPT.md (video), WebPulse-SNH26.pptx, screenshots/
public/           index.html (landing), app.html, compare.html, results.html, manifest, icon, img/
```

## 5. Running it

Needs **Node.js ≥ 22.6** (the Mac has 22.x). TypeScript runs directly through Node's type stripping, so always use the npm scripts (they pass `--experimental-strip-types`). Running `node scripts/build.ts` directly fails on Node < 22.18.

```bash
npm install
npm run build        # esbuild → dist/
npm start            # http://localhost:8080 (moves to 8081… if busy; PORT=3000 npm start to choose)
npm run check        # typecheck + tests + build
npm run train        # retrain model → src/sdk/weights.ts + bench/results/model.json
npx playwright install chromium && npm run bench   # ~25 min, BENCH_RUNS / BENCH_SCENARIOS / BENCH_DAYS env vars
```

Pages: `/` landing · `/compare` live side-by-side (main demo) · `/app` rider app + Network Lab (`?mode=predictive|reactive|baseline`) · `/results` benchmarks.

Lab API (not network-emulated): `POST /lab/start {sessions, scenario, delayMs}`, `/lab/stop`, `/lab/manual {session, state}` (validated), `/lab/reset`, `GET /lab/state`, `/lab/truth`, `/lab/scenarios`.

## 6. Scenarios (`src/shared/scenarios.ts`)

All 80 s: **Metro tunnel** (15 s fade, 20 s outage), **Rural 4G** (one fading drop + one sudden drop), **Leaving Wi-Fi** (fade, 6 s gap, then 4G), **Lift / basement** (3 s warning, 16 s outage), **Crowded market** (lossy for a minute, 5 s blackout), **Daily metro commute** (3 s warning but a fixed GPS route, for Dead-Zone Memory; run several "days").

## 7. Current results (bench/results/latest.md, 2 runs per scenario)

| Across 5 scenarios | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 32 | 38.5 | **40** |
| Errors shown to the rider | 2 | 7 | **0** |
| Time stuck on spinners | 138.1 s | 63.0 s | **23.6 s** |
| Data over the link | 12,054 KB | 14,276 KB | **7,528 KB** |
| Lost actions / duplicate payments | 0 / 0 | 0 / 0 | 0 / 0 |

* Warning before the first drop: metro 14.8 s, rural 15.6 s, Wi-Fi 11.4 s, lift 3.5 s, crowded 4.2 s.
* Dead-Zone Memory (commute): day 1 → 1.0 s, day 2 → 27.8 s, day 3 → 27.8 s, day 4 → 32.0 s.
* Model on held-out scenarios: precision 84 %, recall 56 % (≥ 3 s warning), median warning 10.9 s. Misses are drops with little or no fade (lift door, sudden cut); Dead-Zone Memory covers those from the second visit.

## 8. Decisions and conventions

* **No runtime dependencies.** The build machine had no access to npm, so the SDK, server and UI use only browser/Node built-ins. Dev deps only: TypeScript, esbuild, Playwright, @types/node. This is also a selling point.
* **TypeScript:** strict; `erasableSyntaxOnly` + `verbatimModuleSyntax` (no enums/namespaces, `import type` for types); imports use the `.ts` extension. Three tsconfigs: browser (`tsconfig.json`), Node (`tsconfig.node.json`), service worker (`tsconfig.sw.json`).
* **The model is trained only on generated traces** (`bench/sim.ts`, 400 traces) and evaluated on the named scenarios, which it never saw. Thresholds are tuned on a separate synthetic validation set (`recall − 4 × false-alert share of healthy time`).
* **Fair comparison:** all three app versions run the same autopilot (same taps, think time, "retry 3 times with 2 s pause"). Offline-first is a strong control (same queue + cache, no prediction). What the rider saw comes from the app; what really happened comes from the server (`/lab/truth`).
* **Before a run** the link is put into the scenario's starting state (`/lab/start` with a 1-hour delay) so the app learns the real baseline; otherwise the jump from localhost to emulated latency looks like a degradation.
* **Commits:** local commits only, authored as `Mayank Raj <rajsingh1301@users.noreply.github.com>`, **no "Co-Authored-By: Claude" lines** (owner's request). The owner pushes to GitHub himself.
* **Deletion:** only inside this project folder. Never touch other projects in `~/developer`.
* **UI copy:** plain words, sentence case, buttons say exactly what happens, errors say what went wrong and what to do.

## 9. Honest limitations (say these if asked)

* Networks are **emulated**, modelled on typical patterns, not recorded on real phones. A field pilot with real riders is the next step.
* Duplicate-payment protection (idempotency keys) is proven by tests, but the benchmark happened to record 0 lost/duplicate actions in every version, so that benefit does not show in the numbers.
* A drop with no warning at a new place cannot be predicted.
* Results come from one machine (headless Chromium, 2 CPUs).

## 10. Status and what is left

Done: SDK, demo app (3 modes), server + emulator, Compare/Results/landing pages, model training, benchmark, 34 tests, README, ARCHITECTURE, SUBMISSION text, DEMO_SCRIPT, PPT (`docs/WebPulse-SNH26.pptx`), usability pass (guided flow, validated forms, loading/error/empty states, mobile).

Left for the owner:
1. `git push` (2 commits were waiting at the time of writing; check `git status`).
2. Record the demo video following `docs/DEMO_SCRIPT.md` (≤ 5 min).
3. Upload the PPT to Google Drive ("anyone with the link") and fill the form using `docs/SUBMISSION.md`.
4. Fill the "Development tools" line in `docs/SUBMISSION.md` honestly (AI coding assistant used) as the rules require.
5. Be ready to explain: the 6 features, why logistic regression, how Dead-Zone Memory works, why idempotency keys, how the emulator works.

If code changes: run `npm run check`; if prediction logic changes, `npm run train` then `npm run bench`, then update README numbers (section "Results"), this file (section 7) and the PPT.
