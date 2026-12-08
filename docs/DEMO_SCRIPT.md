# Demo video script

The demo video (2:50, 1080p, voice-over) follows this script. Every scene is recorded from the real app; to re-record in your own voice, read the narration column at the times shown.

| Time | On screen | Narration |
|---|---|---|
| 0:00 | Landing page: the hero chart draws itself | This is WebPulse. It lets a web app see a network drop coming, about fifteen seconds early, and get ready before the user feels it. |
| 0:10 | Problem slide: a rider's payment failing in a tunnel | Today, apps only find out after a request fails. A delivery rider in a metro tunnel taps pay, the app hangs on a spinner, and a retry can even charge the customer twice. |
| 0:22 | Compare page, Metro tunnel: cursor moves to Run and clicks | Here, the same rider does the same deliveries in three apps at once: a standard app, a good offline-first app, and WebPulse. The network is a metro tunnel. Let's run it. |
| 0:42 | The run starts; all three apps delivering | At first, the network is healthy, and all three apps keep delivering. |
| 0:52 | ~29 s into the run: the dashed "WebPulse warned" line appears; WebPulse's phone shows Drop likely | Now the signal starts to fade. WebPulse warns right here, about fifteen seconds before the tunnel. It sends pending work, saves the next screens, and shrinks uploads. |
| 1:10 | Inside the tunnel: all phones show "No service"; the standard app is stuck uploading | Inside the tunnel, there is no network. The standard app is stuck uploading a photo. WebPulse keeps working from what it saved. |
| 1:29 | Signal returns; saved work syncs | When the signal comes back, everything syncs once, in order. Nothing is lost, and nothing is charged twice. |
| 1:46 | Scoreboard: WebPulse 8 orders, 0 errors, least waiting, warned ~16 s ahead | The final score: WebPulse finished the most orders, showed zero errors, and waited the least. |
| 1:54 | Rider app: Network Lab playing Metro tunnel; forecast panel with risk, ETA, reason and action log | Every decision is explained. In the rider app, the forecast panel shows the drop risk, the time left, the reason, and what WebPulse did about it. |
| 2:09 | Results page: four cards, then the route chart | Across five bad networks, measured automatically: five times less waiting, twenty-five percent more orders, zero errors, and a third less data. It also learns your route. From the second day, it warns twenty-eight seconds before the tunnel. |
| 2:28 | Landing page, "Add it to your app": code and server requirements | WebPulse is a small TypeScript SDK, under nine kilobytes, with no dependencies. An app adds a few lines, and its server needs a ping route and idempotency keys. |
| 2:41 | Closing slide with the live demo and GitHub links | WebPulse. Know the network will drop, before your users do. Try the live demo from the link on screen. |

Tips for a re-recording: keep the Compare run in one take (it is 80 s), and start the narration for the warning a second before the dashed line appears.
