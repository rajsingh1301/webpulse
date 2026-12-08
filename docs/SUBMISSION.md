# Submission details (copy into the SNH'26 form)

**Track:** Track 2: Web Development
**Problem statement:** 04SNH-WD-04 · WebPulse (Predictive Network-Aware Application)
**Project title:** WebPulse: network weather for web apps

## Problem statement

Web apps react to bad networks only after a request has already failed. In India the network drops many times a day (metro tunnels, lifts, basements, trains, weak rural 4G, leaving office Wi-Fi), and every drop shows up as a hung spinner, a lost form, a stuck payment, or a retry that charges the customer twice. The people hurt most are those who work on the move: delivery riders, field agents, health workers. The challenge asks for an application that predicts short-term connectivity drops and adapts loading, API calls, sync, media quality, compression, caching and compute placement before the drop, with measurable improvement under simulated degradation.

## Proposed solution

WebPulse is a zero-dependency TypeScript SDK (under 9 KB gzipped) that gives any web app a live "network weather forecast" and acts on it:

1. **Forecast:** heartbeat probes and real requests feed a feature tracker (median-filtered RTT level, slope, jitter, loss, timeouts). A logistic-regression model, trained on 400 generated network traces and evaluated on five unseen scenarios, outputs a drop risk and ETA. **Dead-Zone Memory** learns on-device where the connection dies (geohash cells) and, from position, speed and heading, warns ~30 s before a known dead zone, even when the signal gives no warning.
2. **Act before the drop (amber):** flush pending writes critical-first; prefetch the screens and map images the user will need next; run periodic sync once, then slow it down; defer analytics; gzip JSON, downscale photos and load light media.
3. **Imminent (red):** cache-first reads, critical writes only, periodic sync paused, on-device compute.
4. **Offline:** durable IndexedDB outbox with priorities and idempotency keys (no double charges), cached reads, app shell from a service worker; prioritised drain on recovery.

A demo food-delivery rider app runs in three builds (standard, offline-first, WebPulse). A Compare page plays the same rider script on all three side by side under the same emulated network, with a live scoreboard. An automated Playwright benchmark records what the rider experienced and what the server actually received.

## Key features

* Drop prediction with ETA and plain-language reasons (trend model + Dead-Zone Memory)
* Pre-drop flush, predictive prefetch, forecast-driven sync frequency, network-aware media quality, adaptive compression, compute placement
* Durable, prioritised, idempotent outbox; level-aware reads; offline app shell
* Live forecast HUD and action ledger ("what WebPulse just did and why")
* Network Lab: per-session network emulator (RTT, jitter, bandwidth, loss, outages, lost responses)
* Side-by-side live comparison and reproducible end-to-end benchmark
* Usable by first-time users: guided rider flow (step tracker, "next up" order), validated cash-payment and custom-network forms, clear loading / error / empty states, mobile layout with app tabs, keyboard focus and reduced-motion support

## Technology stack

TypeScript (strict) · browser APIs only in the SDK (Fetch, AbortController, IndexedDB, Cache Storage, CompressionStream, OffscreenCanvas, Geolocation, Service Worker) · Node.js `http` server · esbuild · Playwright + headless Chromium for benchmarks · node:test. No runtime dependencies.

## Technical architecture / workflow

See `docs/ARCHITECTURE.md`. Sensing → features → logistic model + Dead-Zone Memory → forecaster (levels, ETA, hysteresis) → policy engine → outbox / cache / payload shaping / compute placement.

## AI / model / dataset details

* **Model:** logistic regression, 6 engineered features, fitted with Newton's method (IRLS) in TypeScript (`bench/train.ts`). Alert thresholds tuned on a separate synthetic validation set.
* **Data:** procedurally generated network traces (`bench/sim.ts`); no external dataset. The five named scenarios are held out for evaluation.
* **Development tools:** _fill in honestly, e.g. "AI coding assistant (Claude) used during development; all code reviewed and understood by the author."_

## Links

* Live demo: https://webpulse-8tdn.onrender.com (main demo: https://webpulse-8tdn.onrender.com/compare)
* Repository: https://github.com/rajsingh1301/webpulse
* Demo video: _add link_
* Presentation: _add Google Drive link_
