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
  target: 'node22',
  format: 'esm',
  // Some bundled CommonJS dependencies call require() for Node built-ins.
  banner: { js: "import { createRequire as __yakbangRequire } from 'node:module'; const require = __yakbangRequire(import.meta.url);" },
  legalComments: 'none',
  logLevel: 'warning',
});

await writeFile(`${fn}/.vc-config.json`, JSON.stringify({
  runtime: 'nodejs22.x',
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  // Keep the raw request stream: the API reads and size-limits bodies itself.
  shouldAddHelpers: false,
  // Quiz generation + separate verification may take several 30-second AI calls.
  maxDuration: 150,
}, null, 2));

await writeFile(`${output}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { src: '^/api/(.*)$', dest: `/api?__yakbang_path=$1`, check: false },
    { handle: 'filesystem' },
    // Single-page app: /auth/callback and any other client path serve index.html.
    { src: '^/(.*)$', dest: '/index.html' },
  ],
}, null, 2));

console.log('Vercel output written to .vercel/output');
