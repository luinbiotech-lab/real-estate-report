// Cloudflare Worker parity guard (2026-12-27, Vercel Pro 해지 대체): every Vercel API function in api/ must be routed by
// worker/index.mjs, vercel.json security headers must match public/_headers and the Worker, and wrangler.jsonc must
// keep secrets out (names only in the dashboard). Static check only: it does not deploy or call anything.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (p) => readFileSync(path.join(root, p), 'utf8');
const apiFiles = [];
(function walk(dir) {
  for (const name of readdirSync(path.join(root, dir))) {
    const rel = `${dir}/${name}`;
    if (name.startsWith('_')) continue;
    if (statSync(path.join(root, rel)).isDirectory()) walk(rel);
    else if (name.endsWith('.mjs')) apiFiles.push(rel);
  }
})('api');
const worker = read('worker/index.mjs');
for (const file of apiFiles) {
  const route = `/${file.replace(/\.mjs$/, '')}`;
  assert.ok(worker.includes(`'${route}'`), `worker/index.mjs routes ${route} (${file})`);
}
const vercel = JSON.parse(read('vercel.json'));
const headers = vercel.headers.find((h) => h.source === '/(.*)').headers;
const headersFile = read('public/_headers');
for (const { key, value } of headers) {
  assert.ok(headersFile.includes(`${key}: ${value}`), `public/_headers has ${key}`);
  assert.ok(worker.includes(`'${key}': '${value}'`), `worker SITE_HEADERS has ${key}`);
}
assert.ok(vercel.rewrites.some((r) => r.source === '/healthz') && worker.includes(`'/healthz'`), '/healthz kept');
const wrangler = read('wrangler.jsonc');
assert.match(wrangler, /"not_found_handling": "single-page-application"/, 'SPA fallback = vercel.json rewrites to /index.html');
assert.doesNotMatch(wrangler, /SERVICE_KEY"\s*:|API_KEY"\s*:|CLIENT_SECRET"\s*:/, 'no secret values in wrangler.jsonc');
console.log(`PASS validate-cloudflare-worker: ${apiFiles.length} API routes, ${headers.length} headers`);
