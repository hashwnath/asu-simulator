/**
 * Decoder for the predicted, residual-coded height grid in public/data/butte.json.
 * The encoder and the format are described in scripts/lib/heightCodec.mjs.
 */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const VALUE = new Int16Array(128).fill(-1);
for (let k = 0; k < ALPHABET.length; k++) VALUE[ALPHABET.charCodeAt(k)] = k;

/** Heights in centimetres (multiples of q), or null when the text does not hold exactly nx * nz values. */
export function decodeHeights(s: string, nx: number, nz: number, q: number): Int32Array | null {
  const n = nx * nz;
  const a = new Int32Array(n);
  let k = 0;
  for (let i = 0; i < n; i++) {
    if (k >= s.length) return null;
    let u: number;
    const ch = s.charCodeAt(k);
    if (ch === 126 /* ~ */) {
      const end = s.indexOf('.', k + 1);
      if (end < 0) return null;
      u = parseInt(s.slice(k + 1, end), 36);
      k = end + 1;
    } else {
      u = ch < 128 ? VALUE[ch] : -1;
      if (u < 0) return null;
      k++;
    }
    const d = u & 1 ? -(u + 1) / 2 : u / 2;
    const r = (i / nx) | 0, c = i - r * nx;
    const p = r === 0 ? (c === 0 ? 0 : a[i - 1]) : c === 0 ? a[i - nx] : a[i - 1] + a[i - nx] - a[i - nx - 1];
    a[i] = p + d;
  }
  if (k !== s.length) return null;
  for (let i = 0; i < n; i++) a[i] *= q;
  return a;
}
