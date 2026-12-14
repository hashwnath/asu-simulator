// Prints the gzipped size of dist/ and fails the build if it reaches the 8 MB budget.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = new URL('../dist/', import.meta.url).pathname;
const BUDGET = 8 * 1024 * 1024;
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : files.push(p); } };
walk(DIST);
let raw = 0, gz = 0;
const rows = files.map((f) => {
  const buf = readFileSync(f);
  const g = /\.(woff2?|png|jpg|webp)$/.test(f) ? buf.length : gzipSync(buf, { level: 9 }).length;
  raw += buf.length; gz += g;
  return [relative(DIST, f), buf.length, g];
}).sort((a, b) => b[2] - a[2]);
const kb = (n) => `${(n / 1024).toFixed(1)} KB`.padStart(10);
console.log('\nLargest files (gzipped):');
for (const [f, r, g] of rows.slice(0, 8)) console.log(`  ${kb(g)}  ${kb(r)} raw  ${f}`);
console.log(`\ndist total: ${(raw / 1048576).toFixed(2)} MB raw, ${(gz / 1048576).toFixed(2)} MB gzipped (budget 8 MB)`);
if (gz >= BUDGET) { console.error('dist is over the 8 MB gzipped budget'); process.exit(1); }
