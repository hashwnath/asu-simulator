/**
 * One fetch per data file, shared by every loader that needs it: the campus reads the road and rail
 * centrelines from life.json to keep plants off carriageways, and city life later reads the whole file,
 * so it is downloaded and parsed once.
 */
const cache = new Map<string, Promise<unknown>>();

export function fetchDataJson<T>(file: string, base = import.meta.env.BASE_URL): Promise<T> {
  const url = `${base}data/${file}`;
  let p = cache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Failed to load ${file}: ${r.status}`);
      return r.json();
    });
    // a failed load may be retried later
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p as Promise<T>;
}
