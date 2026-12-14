/**
 * Encoder for the Tempe Butte height grid in public/data/butte.json (decoder: src/world/heightCodec.ts).
 *
 * Heights are stored in steps of `q` centimetres. Each value is predicted from its west, north and
 * north-west neighbours (a + b - c, which follows a smooth slope exactly), and only the residual is
 * written: zigzag-mapped, then one character from ALPHABET when it is under 62, or "~" + base 36 + "."
 * when it is larger. Residuals on real terrain are tiny, so the text gzips to about a third of the old
 * raw Int16 base64, which matters because this file is fetched before the first frame.
 */
export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function encodeHeights(cm, nx, nz, q) {
  const a = Int32Array.from(cm, (v) => Math.round(v / q));
  let s = '';
  for (let r = 0; r < nz; r++) {
    for (let c = 0; c < nx; c++) {
      const i = r * nx + c;
      const p = r === 0 ? (c === 0 ? 0 : a[i - 1]) : c === 0 ? a[i - nx] : a[i - 1] + a[i - nx] - a[i - nx - 1];
      const d = a[i] - p;
      const u = d >= 0 ? d * 2 : -d * 2 - 1;
      s += u < 62 ? ALPHABET[u] : `~${u.toString(36)}.`;
    }
  }
  return s;
}
