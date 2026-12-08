# WebPulse: project context

Read this first. It explains what this project is, why it is built the way it is, where everything lives, and what is still left to do. Keep it up to date when something important changes.

## 1. What this is

**WebPulse** predicts that a web app's network connection is about to drop (seconds ahead) and changes how the app behaves *before* the drop: it sends important data now, saves the next screens, shrinks uploads, slows background sync and switches to offline mode.

It is made of:

* a **zero-dependency TypeScript SDK** (`src/sdk`, under 9 KB gzipped) that any web app can use;
* a **demo app**: a food-delivery rider's day (orders, pick-up, proof photo, cash/UPI payment), built in three versions to compare;
* a **Node.js server** that serves the demo API and **emulates bad networks per session**;
* a **benchmark lab** (Playwright + headless Chromium) and a **model trainer** that prove the improvement with numbers.

## 2. Hackathon

* **Event:** SpectoV National Hackathon 2026 (SNH'26), site: https://snh.hiringspectov.com
* **Track:** Track 2, Web Development
* **Problem statement:** **04SNH-WD-04: WebPulse (Predictive Network-Aware Application)**
* **Entry:** individual. Participant: Mayank Raj (GitHub `rajsingh1301`)
* **Repo:** https://github.com/rajsingh1301/webpulse (local copy: `~/developer/webpulse`)
* **Live:** https://webpulse-8tdn.onrender.com on Render (free plan, `render.yaml`; redeploys on every push to `main`; sleeps after 15 min idle, ~1 min to wake)
* **Submission needs:** PPT (Google Drive link, SNH format), GitHub repo, demo video (max 5 min), written project details.
* **Deadline:** 6 Dec 2026 on the site, extended to **8 Dec 2026** by email to the owner. Evaluation 7–13 Dec, winners 14 Dec.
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
  pulse.ts          main runtime: probes, policy engine, get/send/getBlob/prefetch/keepReady/every/compute/prepareImage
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
  results.ts        /results page: benchmark cards and tables (data comes from /bench-results/latest.js, so no loading flash)
  landing.ts        / page: hero signal chart (drawn from scenario data), copy buttons, one-time reveals, GitHub star count
  record.ts         /record page: records a real network on a phone (1 check/s), exports a trace file
  nav.ts            top-bar "water drop" indicator (Motion springs), sticky header state
  chart.ts          shared monotone curve smoothing; once.ts = first-visit-per-session helper for intro animations
  dom.ts            tiny hyperscript helper + shared top bar
  theme.ts          light/dark mode: follows the device, top-bar button overrides (saved in localStorage, applied in each page's <head> before first paint)
  photo.ts          simulated camera (~300 KB JPEG)
  styles.css        all styles (tokens on :root)
src/sw/sw.ts      app-shell service worker (network-first, cache fallback)
src/shared/       scenarios.ts (network traces + simulated GPS route), recorded.ts (phone recordings, generated by import-trace), types.ts, bench-types.ts, metrics.ts
server/           index.ts (API, lab routes, static files, idempotency), chaos.ts (per-session network emulator),
                  data.ts (per-session demo data + truth), map.ts (HD/light SVG maps)
bench/            sim.ts (offline probe simulator), train.ts (model training + held-out eval),
                  run.ts (end-to-end Playwright benchmark), report.ts (markdown report), results/ (committed results),
                  import-trace.ts (phone recording → scenario), traces/ (raw phone recordings)
test/             node:test unit + integration tests (37), incl. the SDK running against the real server
docs/             ARCHITECTURE.md, SUBMISSION.md (form text), DEMO_SCRIPT.md (video), WebPulse-SNH26.pptx, screenshots/
public/           index.html (landing), app.html, compare.html, results.html, record.html, manifest, icon, img/
```

## 5. Running it

Needs **Node.js ≥ 22.6** (the Mac has 22.x). TypeScript runs directly through Node's type stripping, so always use the npm scripts (they pass `--experimental-strip-types`). Running `node scripts/build.ts` directly fails on Node < 22.18.

```bash
npm install
npm run build        # esbuild → dist/
npm start            # http://localhost:8080 (moves to 8081… if busy; PORT=3000 npm start to choose)
npm run check        # typecheck + tests + build
npm run train        # retrain model → src/sdk/weights.ts + bench/results/model.json
npx playwright install chromium && npm run bench   # ~35 min for 2 runs; BENCH_RUNS / BENCH_SCENARIOS / BENCH_DAYS / BENCH_APP_PARAMS env vars
npm run import-trace -- <file> --name "…"        # phone recording from /record → replayable scenario
```

Pages: `/` landing · `/compare` live side-by-side (main demo) · `/app` rider app + Network Lab (`?mode=predictive|reactive|baseline`; `?ready=0` turns keepReady off, for A/B runs only) · `/results` benchmarks · `/record` phone network recorder (open it from the phone on the same Wi-Fi: `http://<laptop-IP>:8080/record`).

Lab API (not network-emulated): `POST /lab/start {sessions, scenario, delayMs}`, `/lab/stop`, `/lab/manual {session, state}` (validated), `/lab/reset`, `GET /lab/state`, `/lab/truth`, `/lab/scenarios`.

## 6. Scenarios (`src/shared/scenarios.ts`)

All 80 s: **Metro tunnel** (15 s fade, 20 s outage), **Rural 4G** (one fading drop + one sudden drop), **Leaving Wi-Fi** (fade, 6 s gap, then 4G), **Lift / basement** (3 s warning, 16 s outage), **Crowded market** (lossy for a minute, 5 s blackout), **Daily metro commute** (3 s warning but a fixed GPS route, for Dead-Zone Memory; run several "days").

## 7. Current results (bench/results/latest.md, 2 runs per scenario)

| Across 5 scenarios | Standard | Offline-first | WebPulse |
|---|---:|---:|---:|
| Orders completed | 32 | 39 | **40** |
| Errors shown to the rider | 2 | 4 | **0** |
| Time stuck on spinners | 143.8 s | 57.1 s | **26.9 s** |
| Data over the link | 11,722 KB | 14,229 KB | **7,719 KB** |
| Lost actions / duplicate payments | 0 / 0.5 | 0 / 0 | 0 / 0 |

* Warning before the first drop: metro 15.8 s, rural 11.9 s, Wi-Fi 12.1 s, lift 3.9 s, crowded 4.5 s.
* Run on 8 Dec 2026 on the owner's Mac (10 CPU, Chromium 153), with keepReady. Earlier results (2 CPU machine, no keepReady) were similar: WebPulse 40 orders, 0 errors, 23.6 s spinners.
* Dead-Zone Memory (commute): day 1 → 1.0 s, day 2 → 27.8 s, day 3 → 27.8 s, day 4 → 31.9 s.
* Model on held-out scenarios: precision 84 %, recall 56 % (≥ 3 s warning), median warning 10.9 s. Misses are drops with little or no fade (lift door, sudden cut); Dead-Zone Memory covers those from the second visit.

## 8. Decisions and conventions

* **No runtime dependencies in the SDK or server.** They use only browser/Node built-ins. This is also a selling point. Dev deps: TypeScript, esbuild, Playwright, @types/node.
* **One UI-only dependency:** `motion` (12.23.12, pinned; Framer Motion's engine without React), used only by the demo site's nav "water drop" (`src/app/nav.ts`). It is bundled into the demo pages, never into the SDK (`dist/webpulse.js`).
* **TypeScript:** strict; `erasableSyntaxOnly` + `verbatimModuleSyntax` (no enums/namespaces, `import type` for types); imports use the `.ts` extension. Three tsconfigs: browser (`tsconfig.json`), Node (`tsconfig.node.json`), service worker (`tsconfig.sw.json`).
* **The model is trained only on generated traces** (`bench/sim.ts`, 400 traces) and evaluated on the named scenarios, which it never saw. Thresholds are tuned on a separate synthetic validation set (`recall − 4 × false-alert share of healthy time`).
* **Fair comparison:** all three app versions run the same autopilot (same taps, think time, "retry 3 times with 2 s pause"). Offline-first is a strong control (same queue + cache, no prediction). What the rider saw comes from the app; what really happened comes from the server (`/lab/truth`).
* **keepReady (always-ready cache) runs in both SDK modes**, so Offline-first gets it too. It is not prediction, and giving it to both keeps "WebPulse vs Offline-first" a test of prediction alone. It only refreshes on a healthy link, backs off once risk ≥ AMBER/2, and uses a 3 s timeout. A/B (Leaving Wi-Fi, Lift, Crowded market; 3 runs each; 8 Dec 2026): Offline-first errors 2.7 → 0; WebPulse spinner time 15.1 s → 11.2 s and data 5,200 → 4,561 KB, with 0 errors either way. The first, simpler version (no back-off, 8 s timeout) did not help WebPulse, hence the back-off.
* **Benchmark noise is large with 2 runs** (the same code gave 5.8 s and 2.1 s on Lift; Crowded market's warning ranged 0–35 s). Don't claim small differences; use an A/B with more runs (`BENCH_SCENARIOS`, `BENCH_RUNS=3`, `BENCH_APP_PARAMS`).
* **Recorded traces:** latency and drops are measured on the phone; bandwidth is estimated from latency (the scenario's `recorded` field says so). Never commit made-up recordings: `src/shared/recorded.ts` must only contain real imports.
* **Before a run** the link is put into the scenario's starting state (`/lab/start` with a 1-hour delay) so the app learns the real baseline; otherwise the jump from localhost to emulated latency looks like a degradation.
* **Commits:** commit on `main` as `Mayank Raj <rajsingh1301@users.noreply.github.com>` (author and committer), **no "Co-Authored-By: Claude" lines** (owner's request). **After every change, once `npm run check` passes, commit and push to GitHub** (owner's request, 8 Dec 2026).
* **Deletion:** only inside this project folder. Never touch other projects in `~/developer`.
* **Colours:** only through the CSS tokens on `:root` in `styles.css`; the dark values are defined twice there (device dark mode, and `[data-theme="dark"]`), so add a new token to both. Text on an ink background uses `--on-ink`. The code block and the phone hardware stay the same in both themes on purpose.
* **UI copy:** plain words, sentence case, buttons say exactly what happens, errors say what went wrong and what to do.

## 9. Honest limitations (say these if asked)

* The built-in networks are **emulated**, modelled on typical patterns. Real phone recordings can now be added with `/record` + `npm run import-trace` (none recorded yet). A field pilot with real riders is the next step.
* Duplicate payments are rare in the benchmark: the standard app charged twice in 1 of 2 Crowded-market runs (8 Dec 2026). Idempotency keys are also proven by tests.
* A drop with no warning at a new place cannot be predicted. keepReady limits the damage (the next orders are always saved), and Dead-Zone Memory warns from the second visit.
* Results come from one machine (headless Chromium, 2 CPUs).

## 10. Status and what is left

Done: SDK, demo app (3 modes), server + emulator, Compare/Results/landing pages, model training, benchmark, 37 tests, keepReady, phone recorder + trace import, UI redesign (Dec 2026), README, ARCHITECTURE, SUBMISSION text, DEMO_SCRIPT, PPT (`docs/WebPulse-SNH26.pptx`), usability pass (guided flow, validated forms, loading/error/empty states, mobile).

Left for the owner:
1. Record the demo video following `docs/DEMO_SCRIPT.md` (≤ 5 min).
2. Upload the PPT to Google Drive ("anyone with the link") and fill the form using `docs/SUBMISSION.md`.
3. Fill the "Development tools" line in `docs/SUBMISSION.md` honestly (AI coding assistant used) as the rules require.
4. Be ready to explain: the 6 features, why logistic regression, how Dead-Zone Memory works, why idempotency keys, how the emulator works, why keepReady runs in both modes.
5. Record a real network on the phone (`/record`: metro ride, lift), import it with `npm run import-trace`, then `npm run train` (tests the model on it) and mention it in the PPT.
6. Record a 15 s real-phone clip for the video: airplane mode mid-delivery, the app keeps working, syncs on return.
7. Add Motion (UI animation library) to the disclosed tools in `docs/SUBMISSION.md`. (Screenshots and the PPT were redone on 8 Dec 2026: `docs/WebPulse-SNH26.pptx` follows the official SNH PPT format, 9 slides with speaker notes.)

If code changes: run `npm run check`; if prediction logic changes, `npm run train` then `npm run bench`, then update README numbers (section "Results"), this file (section 7), the landing page numbers (`public/index.html` cards + hero stats, `WARN_LEAD_SEC` in `src/app/landing.ts`) and the PPT. The Results page updates itself.
