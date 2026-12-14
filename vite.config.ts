import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

/**
 * Writes dist/sw.js from src/sw/sw-template.js with a content hash for every file in dist/, so the
 * service worker can cache each file once per version across deploys (GitHub Pages can't send
 * long-lived Cache-Control headers). The critical path (HTML, JS, CSS, fonts, campus data) is precached; the post chain is not (phones never use it), but it is cached once a desktop loads it.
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
        || (/^assets\/.*\.(js|css)$/.test(r) && !/labScene|postChain/.test(r))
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

/**
 * On desktop the post chain (src/engine/postChain.ts, ~180 KB gzipped) is needed before the first frame,
 * but it is a dynamic import, so the browser would only ask for it once the entry JS has run. This adds a
 * tiny inline script that starts downloading it straight away, only when main.ts will pick a quality tier
 * that uses it (no coarse pointer, or ?quality=high|medium). Phones on 'low' still never download it.
 */
function desktopPostPreload(): Plugin {
  let base = './';
  return {
    name: 'asu-desktop-post-preload',
    apply: 'build',
    configResolved(c) { base = c.base; },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const chunk = Object.values(ctx.bundle ?? {}).find((c) => c.type === 'chunk' && c.name === 'postChain');
        if (!chunk) return html;
        const href = JSON.stringify(base + chunk.fileName);
        const script = `<script>(function(){var q=new URLSearchParams(location.search).get('quality');` +
          `var post=q==='high'||q==='medium'||(q!=='low'&&!(window.matchMedia&&matchMedia('(pointer: coarse)').matches));` +
          `if(!post)return;var l=document.createElement('link');l.rel='modulepreload';l.href=${href};document.head.appendChild(l);})()</script>`;
        return html.replace('</head>', `    ${script}\n  </head>`);
      },
    },
  };
}

// base './' keeps every asset path relative, so dist/ works unchanged at hashwnath.github.io/asu-simulator/,
// at a domain root (Vercel, asusimulator.com) and on Cloudflare Pages. BASE_PATH=/asu-simulator/ (or /)
// pins an absolute base if a host ever needs one.
export default defineConfig({
  base: process.env.BASE_PATH || './',
  plugins: [swManifest(), desktopPostPreload()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    // only three's core goes in the shared 'three' chunk; its examples (GLTFLoader, meshopt) ride with
    // whichever chunk imports them, so the lazily loaded Sparky model keeps its loader off the critical path
    rollupOptions: { output: { manualChunks: (id: string) => (id.includes('node_modules/three/build/') ? 'three' : undefined) } },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
} as any);
