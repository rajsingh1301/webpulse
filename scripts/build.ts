import { build } from 'esbuild';
import { mkdir, stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';

await mkdir('dist', { recursive: true });

const common = { bundle: true, minify: true, sourcemap: true, target: 'es2022', logLevel: 'warning' as const };

await Promise.all([
  build({ ...common, entryPoints: { app: 'src/app/main.ts', compare: 'src/app/compare.ts', results: 'src/app/results.ts', nav: 'src/app/nav.ts', landing: 'src/app/landing.ts', record: 'src/app/record.ts' }, outdir: 'dist', format: 'iife' }),
  build({ ...common, entryPoints: { app: 'src/app/styles.css' }, outdir: 'dist' }),
  build({ ...common, entryPoints: { sw: 'src/sw/sw.ts' }, outdir: 'dist', format: 'iife' }),
  // The SDK on its own, as a library: this is what an app would ship.
  build({ ...common, entryPoints: { webpulse: 'src/sdk/index.ts' }, outdir: 'dist', format: 'esm' }),
]);

const sdk = await readFile('dist/webpulse.js');
const size = (await stat('dist/webpulse.js')).size;
console.log(`Built dist/. SDK: ${(size / 1024).toFixed(1)} KB minified, ${(gzipSync(sdk).length / 1024).toFixed(1)} KB gzipped, 0 dependencies.`);
