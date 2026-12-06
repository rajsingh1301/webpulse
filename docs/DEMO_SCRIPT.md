# Demo video script (≤ 5 minutes)

Record the screen at 1440p or 1080p. Start the server with `npm start` first.

| Time | Screen | What to say (Hinglish or English) |
|---|---|---|
| 0:00–0:30 | Landing page `/` | "Every day in India the network drops: metro, lift, basement, weak 4G. Apps only notice after a request has failed. A delivery rider loses the payment, the form, the time. WebPulse predicts the drop before it happens and prepares the app." |
| 0:30–2:30 | `/compare`, scenario **Metro tunnel**, press **Run this scenario** | "Same rider, same taps, same network, three apps. Left: a normal app. Middle: a good offline-first app. Right: WebPulse." Point at the chart as latency rises around 30 s, and at the dashed **WebPulse warned** marker. "Here the signal starts fading. WebPulse's HUD turns amber: *drop predicted in ~12 s*. Look at its panel, *What it did, and why*: it synced orders once more and slowed background sync, saved the next screens and maps, shrank the photo and compressed the GPS trail. The next order it opens shows the light 1 KB map, with the reason written under it." During the outage: "The normal app is stuck on a spinner and shows errors. Offline-first can't open orders it never saw. WebPulse keeps working: the screens were saved before the tunnel." After: read the verdict row (orders, errors, spinner time, warning seconds). |
| 2:30–3:30 | `/compare`, **Daily metro commute**, run twice | "Some drops give no warning, like a tunnel mouth. Day 1: almost no warning. But WebPulse remembers where the network died, only on the phone. Day 2: it warns ~30 s before we reach the tunnel." |
| 3:30–4:15 | `/results` | "We benchmarked this automatically with Playwright across four scenarios." Read the hero numbers. "The predictor was trained on generated traces and tested on scenarios it never saw: precision and recall are here." |
| 4:15–4:50 | Code: `src/sdk/pulse.ts`, README SDK snippet | "It's a 7 KB, zero-dependency TypeScript SDK. Any app adds it in five lines: `get`, `send`, `prepareImage`, `compute`." |
| 4:50–5:00 | Landing page | "WebPulse: your app should know the network is about to drop, before your user does." |

Tips: run each scenario once before recording so the browser has the app cached; keep the browser at 100% zoom; close other tabs.
