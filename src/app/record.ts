/**
 * /record: measure a real network on a phone and save it as a trace the emulator can replay.
 * Once a second it times a tiny request to a public connectivity-check URL (the same kind
 * Android uses). Failed or slow probes are kept as `null`. Everything stays on the phone
 * (localStorage) until the person downloads the file. Convert it with `npm run import-trace`.
 */
import { h, mount, svg, topbar } from './dom.ts';

const KEY = 'webpulse:recording';
const DEFAULT_PROBE = 'https://www.gstatic.com/generate_204';
const INTERVAL_MS = 1000;
const TIMEOUT_MS = 2500;
const CHART_SECONDS = 120;

interface Sample {
  t: number;
  rtt: number | null;
  lat?: number;
  lon?: number;
}

interface Recording {
  format: 'webpulse-trace';
  version: 1;
  startedAt: string;
  probe: string;
  intervalMs: number;
  timeoutMs: number;
  userAgent: string;
  samples: Sample[];
}

// ------------------------------------------------------------------ state

let rec: Recording | null = load();
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let geoId: number | null = null;
let lastFix: { lat: number; lon: number } | null = null;
let wake: { release: () => Promise<void> } | null = null;
let hiddenAt: number | null = null;
let pausedNote = '';

function load(): Recording | null {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Recording | null;
    return r && r.format === 'webpulse-trace' ? r : null;
  } catch {
    return null;
  }
}
function save(): void {
  try {
    if (rec) localStorage.setItem(KEY, JSON.stringify(rec));
    else localStorage.removeItem(KEY);
  } catch {
    // storage full or blocked: the recording is still in memory until the page closes
  }
}

// ------------------------------------------------------------------ measuring

async function probe(url: string): Promise<number | null> {
  const ctrl = new AbortController();
  const stop = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const t0 = performance.now();
  try {
    // no-cors: the response is opaque, but the timing is what we need.
    await fetch(`${url}${url.includes('?') ? '&' : '?'}t=${Date.now()}`, { mode: 'no-cors', cache: 'no-store', signal: ctrl.signal });
    return Math.round(performance.now() - t0);
  } catch {
    return null;
  } finally {
    clearTimeout(stop);
  }
}

async function tick(): Promise<void> {
  if (!running || !rec) return;
  const started = Date.now();
  const rtt = await probe(rec.probe);
  if (!running || !rec) return;
  const s: Sample = { t: Math.round((started - Date.parse(rec.startedAt)) / 100) / 10, rtt };
  if (lastFix) {
    s.lat = lastFix.lat;
    s.lon = lastFix.lon;
  }
  rec.samples.push(s);
  if (rec.samples.length % 5 === 0) save();
  draw();
  timer = setTimeout(() => void tick(), Math.max(0, INTERVAL_MS - (Date.now() - started)));
}

async function keepAwake(): Promise<boolean> {
  const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } };
  if (!nav.wakeLock) return false;
  try {
    wake = await nav.wakeLock.request('screen');
    return true;
  } catch {
    return false;
  }
}

async function start(): Promise<void> {
  if (running || rec) return;
  const probeUrl = probeInput.value.trim() || DEFAULT_PROBE;
  if (!/^https?:\/\//.test(probeUrl)) {
    setStatus('The check URL must start with https:// or http://.', 'error');
    return;
  }
  rec = { format: 'webpulse-trace', version: 1, startedAt: new Date().toISOString(), probe: probeUrl, intervalMs: INTERVAL_MS, timeoutMs: TIMEOUT_MS, userAgent: navigator.userAgent, samples: [] };
  running = true;
  pausedNote = '';
  if (gpsInput.checked && navigator.geolocation) {
    geoId = navigator.geolocation.watchPosition(
      (p) => (lastFix = { lat: p.coords.latitude, lon: p.coords.longitude }),
      () => setStatus('Location is off or not allowed. Recording the network only.', 'warn'),
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
  }
  const awake = await keepAwake();
  setStatus(awake ? 'Recording. The screen will stay on.' : 'Recording. Keep the screen on: this browser cannot keep it awake for you.', awake ? 'ok' : 'warn');
  save();
  void tick();
  draw();
}

function stop(): void {
  running = false;
  if (timer) clearTimeout(timer);
  timer = null;
  if (geoId !== null) navigator.geolocation.clearWatch(geoId);
  geoId = null;
  void wake?.release().catch(() => undefined);
  wake = null;
  save();
  setStatus('Stopped. Download the recording, then import it on your computer.', 'ok');
  draw();
}

function download(): void {
  if (!rec) return;
  const blob = new Blob([JSON.stringify(rec)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `webpulse-trace-${rec.startedAt.slice(0, 16).replace(/[:T]/g, '-')}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function discard(): void {
  if (running) return;
  rec = null;
  save();
  setStatus('Recording discarded.', 'ok');
  draw();
}

document.addEventListener('visibilitychange', async () => {
  if (!running) return;
  if (document.hidden) {
    hiddenAt = Date.now();
    return;
  }
  if (hiddenAt && Date.now() - hiddenAt > 4000) pausedNote = `The page was in the background for ${Math.round((Date.now() - hiddenAt) / 1000)} s. That stretch may be missing.`;
  hiddenAt = null;
  // The wake lock is released when the page is hidden; take it again.
  if (!wake) await keepAwake();
  draw();
});

// ------------------------------------------------------------------ summary

function drops(samples: Sample[]): number {
  let n = 0;
  let run = 0;
  for (const s of samples) {
    run = s.rtt === null ? run + 1 : 0;
    if (run === 2) n++;
  }
  return n;
}

function fmtDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m ? `${m} min ${s} s` : `${s} s`;
}

// ------------------------------------------------------------------ view

const status = h('p', { class: 'rec-status', role: 'status', 'aria-live': 'polite' });
function setStatus(text: string, kind: 'ok' | 'warn' | 'error'): void {
  status.textContent = text;
  status.className = `rec-status rec-${kind}`;
}
const gpsInput = h('input', { type: 'checkbox', id: 'rec-gps' }) as HTMLInputElement;
const probeInput = h('input', { type: 'url', id: 'rec-probe', value: DEFAULT_PROBE, autocomplete: 'off', spellcheck: 'false' }) as HTMLInputElement;
const panel = h('div', { class: 'rec-panel' });

function chart(samples: Sample[]): SVGElement {
  const W = 600;
  const H = 120;
  const now = samples.length ? samples[samples.length - 1].t : 0;
  const recent = samples.filter((s) => s.t > now - CHART_SECONDS);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'rec-chart', role: 'img', 'aria-label': 'Latency over the last two minutes. Red marks failed checks.' });
  const bw = W / CHART_SECONDS;
  for (const s of recent) {
    const x = W - (now - s.t) * bw - bw;
    if (s.rtt === null) {
      root.append(svg('rect', { x: x.toFixed(1), y: 0, width: Math.max(1, bw - 1).toFixed(1), height: H, class: 'rec-fail' }));
      continue;
    }
    const v = Math.log10(Math.min(Math.max(s.rtt, 20), 3000));
    const hh = Math.max(2, ((v - Math.log10(20)) / (Math.log10(3000) - Math.log10(20))) * H);
    root.append(svg('rect', { x: x.toFixed(1), y: (H - hh).toFixed(1), width: Math.max(1, bw - 1).toFixed(1), height: hh.toFixed(1), class: s.rtt > 600 ? 'rec-slow' : 'rec-ok' }));
  }
  return root;
}

function draw(): void {
  const samples = rec?.samples ?? [];
  const last = samples[samples.length - 1];
  const dur = last ? last.t : 0;
  const stats = h(
    'dl',
    { class: 'rec-stats' },
    h('div', {}, h('dt', {}, 'Recording time'), h('dd', {}, fmtDuration(dur))),
    h('div', {}, h('dt', {}, 'Checks'), h('dd', {}, String(samples.length))),
    h('div', {}, h('dt', {}, 'Network drops'), h('dd', {}, String(drops(samples)))),
    h('div', {}, h('dt', {}, 'Latency now'), h('dd', {}, !last ? '–' : last.rtt === null ? 'no network' : `${last.rtt} ms`)),
  );
  const actions = running
    ? [h('button', { class: 'btn primary big', type: 'button', onclick: stop }, 'Stop recording')]
    : rec
      ? [
          h('button', { class: 'btn primary big', type: 'button', onclick: download }, 'Download recording'),
          h('button', { class: 'btn big', type: 'button', onclick: discard }, 'Discard'),
        ]
      : [h('button', { class: 'btn primary big', type: 'button', onclick: () => void start() }, 'Start recording')];
  const saved = !running && rec && samples.length;
  panel.replaceChildren(
    samples.length || running ? stats : '',
    samples.length ? chart(samples) : '',
    pausedNote ? h('p', { class: 'rec-status rec-warn' }, pausedNote) : '',
    h('div', { class: 'cta' }, actions),
    saved
      ? h(
          'div',
          { class: 'rec-next' },
          h('b', {}, 'On your computer, in the project folder:'),
          h('pre', {}, `npm run import-trace -- ~/Downloads/webpulse-trace-….json --name "Metro, Blue Line"`),
          h('p', {}, 'Add --from and --to (seconds) to keep only the interesting part.'),
        )
      : '',
  );
  gpsInput.disabled = running || !!rec;
  probeInput.disabled = running || !!rec;
}

mount(
  document.getElementById('root') as HTMLElement,
  h(
    'div',
    { class: 'page record' },
    topbar(),
    h(
      'div',
      { class: 'rec-intro' },
      h('h1', {}, 'Record a real network'),
      h('p', {}, 'Open this page on your phone, press Start, then take a metro ride or a lift. Keep this page open and the screen on until you stop.'),
    ),
    h(
      'div',
      { class: 'rec-options' },
      h('label', { class: 'rec-check', for: 'rec-gps' }, gpsInput, 'Also record location (lets Dead-Zone Memory learn the place)'),
      h('details', {}, h('summary', {}, 'Connection check URL'), h('label', { for: 'rec-probe', class: 'rec-label' }, 'Timed once a second'), probeInput),
    ),
    status,
    panel,
    h('p', { class: 'rec-privacy' }, 'Each check is a tiny request to the URL above (by default Google’s connectivity check, the one Android uses). The recording and any location stay on this phone until you download the file.'),
  ),
);

if (rec) setStatus(`A recording from ${new Date(rec.startedAt).toLocaleString()} is saved on this phone.`, 'ok');
else setStatus('Ready.', 'ok');
draw();
