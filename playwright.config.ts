import { defineConfig, devices } from '@playwright/test';

// E2E_BROWSER picks the engine and device profile: chromium (default), firefox, webkit, phone (Pixel 7) or iphone.
const DEVICE: Record<string, string> = { chromium: 'Desktop Chrome', firefox: 'Desktop Firefox', webkit: 'Desktop Safari', phone: 'Pixel 7', iphone: 'iPhone 14' };
const browser = process.env.E2E_BROWSER && DEVICE[process.env.E2E_BROWSER] ? process.env.E2E_BROWSER : 'chromium';
const isChromium = browser === 'chromium' || browser === 'phone';
const executablePath = isChromium ? process.env.E2E_CHROMIUM_PATH || undefined : undefined;
const args: string[] = !isChromium ? [] : process.env.E2E_CHROMIUM_ARGS ? JSON.parse(process.env.E2E_CHROMIUM_ARGS) : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const desktop = browser === 'chromium' || browser === 'firefox' || browser === 'webkit';

export default defineConfig({
  testDir: 'tests/e2e',
  // CI runners have no GPU: software WebGL draws a frame in seconds, slowest outside desktop Chromium
  timeout: process.env.E2E_BROWSER && process.env.E2E_BROWSER !== 'chromium' ? 420_000 : 300_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results/artifacts',
  use: {
    baseURL: 'http://localhost:4173/',
    ...devices[DEVICE[browser]],
    ...(desktop ? { viewport: { width: 1280, height: 720 } } : {}),
    // headless Firefox can't create a WebGL context on a GPU-less runner; CI runs it headed under xvfb
    ...(process.env.E2E_HEADED ? { headless: false } : {}),
    launchOptions: {
      executablePath, args,
      // headless Firefox on a GPU-less CI runner blocks WebGL unless told to use software rendering
      ...(browser === 'firefox' ? { firefoxUserPrefs: { 'webgl.force-enabled': true, 'webgl.disabled': false, 'gfx.webrender.software': true } } : {}),
    },
  },
  webServer: {
    command: 'npx vite build && npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173/',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
