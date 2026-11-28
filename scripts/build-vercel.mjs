// Builds the Vercel Build Output API (v3) layout in .vercel/output:
//   static/            -> the Vite build (dist/)
//   functions/api.func -> every /api/* route, bundled into one Node.js function
// Run after `npm run build`. Secrets are read from Vercel environment variables at runtime only.
import { build } from 'esbuild';
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = `${root}.vercel/output`;
const fn = `${output}/functions/api.func`;

await rm(output, { recursive: true, force: true });
await mkdir(fn, { recursive: true });
await cp(`${root}dist`, `${output}/static`, { recursive: true });

await build({
  entryPoints: [`${root}server/vercel-entry.ts`],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  // Some bundled CommonJS dependencies call require() for Node built-ins.
  banner: { js: "import { createRequire as __yakbangRequire } from 'node:module'; const require = __yakbangRequire(import.meta.url);" },
  legalComments: 'none',
  logLevel: 'warning',
});

await writeFile(`${fn}/.vc-config.json`, JSON.stringify({
  runtime: 'nodejs24.x',
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  // Keep the raw request stream: the API reads and size-limits bodies itself.
  shouldAddHelpers: false,
  // Quiz generation + separate verification may take several 30-second AI calls.
  maxDuration: 150,
  // Users are in Korea and the MFDS API (apis.data.go.kr) is in Korea: run in Seoul.
  regions: ['icn1'],
}, null, 2));

const securityHeaders = {
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Photos use a file input, not getUserMedia; nothing here needs these device APIs.
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

await writeFile(`${output}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    // Every response, including API and fallbacks, gets the security headers.
    { src: '^/(.*)$', headers: securityHeaders, continue: true },
    // Vite fingerprints everything in /assets, so it can be cached for a year.
    { src: '^/assets/(.*)$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '^/api/(.*)$', dest: `/api?__yakbang_path=$1`, check: false },
    { handle: 'filesystem' },
    // A missing file (old asset after a redeploy, favicon.ico, ...) is a real 404, not the app shell.
    { src: '^/assets/.*$', status: 404, headers: { 'Cache-Control': 'no-store' } },
    { src: '^/.*\\.[A-Za-z0-9]+$', status: 404 },
    // Single-page app: /auth/callback and any other client path serve index.html.
    { src: '^/(.*)$', dest: '/index.html' },
  ],
}, null, 2));

console.log('Vercel output written to .vercel/output');
