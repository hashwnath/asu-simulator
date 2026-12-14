import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Writes dist/sw.js from src/sw/sw-template.js with a content hash for every file in dist/, so the
 * service worker can cache each file once per version across deploys (GitHub Pages can't send
 * long-lived Cache-Control headers). The critical path (HTML, JS, CSS, fonts, campus data) is precached.
 */
function swManifest(): Plugin {
  let outDir = 'dist';
  return {
    name: 'asu-sw-manifest',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const files: string[] = [];
      const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
      walk(outDir);
      const manifest: Record<string, string> = {};
      for (const f of files) {
        const rel = relative(outDir, f).split(sep).join('/');
        if (rel === 'sw.js') continue;
        manifest[rel] = createHash('sha1').update(readFileSync(f)).digest('hex').slice(0, 12);
      }
      const critical = Object.keys(manifest).filter((r) =>
        r === 'index.html'
        || (/^assets\/.*\.(js|css)$/.test(r) && !/labScene/.test(r))
        || /^assets\/inter-latin-300-normal.*\.woff2$/.test(r)
        || /^data\/(buildings|paths|vegetation|terrain|meta)\.json$/.test(r));
      const build = createHash('sha1').update(JSON.stringify(manifest)).digest('hex').slice(0, 12);
      const sw = readFileSync('src/sw/sw-template.js', 'utf8')
        .replace("const BUILD = '__BUILD__'", () => `const BUILD = ${JSON.stringify(build)}`)
        .replace('const MANIFEST = __MANIFEST__', () => `const MANIFEST = ${JSON.stringify(manifest)}`)
        .replace('const CRITICAL = __CRITICAL__', () => `const CRITICAL = ${JSON.stringify(critical)}`);
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

// base './' keeps every asset path relative, so dist/ works unchanged at hashwnath.github.io/asu-simulator/,
// at a domain root (Vercel, asusimulator.com) and on Cloudflare Pages. BASE_PATH=/asu-simulator/ (or /)
// pins an absolute base if a host ever needs one.
export default defineConfig({
  base: process.env.BASE_PATH || './',
  plugins: [swManifest()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: { output: { manualChunks: (id: string) => (id.includes('node_modules/three') ? 'three' : undefined) } },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
} as any);
