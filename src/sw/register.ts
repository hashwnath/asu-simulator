/**
 * Registers dist/sw.js (built from src/sw/sw-template.js by vite.config.ts). Call it after the first
 * playable frame so the worker's precache never competes with the first visit for bandwidth.
 * Skipped in dev, on http:// hosts other than localhost (browsers refuse), and with ?nosw.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  if (new URLSearchParams(location.search).has('nosw')) {
    navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
    return;
  }
  const idle = (cb: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 1500));
  idle(() => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch((e) => console.debug('[sw] not registered', e));
  });
}
