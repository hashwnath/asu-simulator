#!/usr/bin/env node
// Check the cut videos against the demo gates (length, codec, size, frame brightness).
//   node scripts/demo/gates.mjs demo-out/final
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SHOTS, LABEL_PX } from './shots.mjs';
const dir = path.resolve(process.argv[2] ?? 'demo-out/final');
const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f]).toString());
const res = [];
const gate = (id, ok, detail) => { res.push({ id, ok, detail }); console.log(ok ? 'PASS' : 'FAIL', id, detail); };
const main = path.join(dir, 'asu-simulator-demo-1080p.mp4');
const p = probe(main);
const v = p.streams.find((s) => s.codec_type === 'video');
const dur = +p.format.duration;
gate('G1 length 25-30 s', dur >= 25 && dur <= 30, `${dur.toFixed(2)} s`);
const mb = (f) => fs.statSync(f).size / 1e6;
gate('G6 LinkedIn MP4', v.codec_name === 'h264' && v.pix_fmt === 'yuv420p' && v.width === 1920 && v.height === 1080 && v.r_frame_rate === '24/1' && !p.streams.some((s) => s.codec_type === 'audio') && mb(main) < 30,
  `${v.codec_name} ${v.pix_fmt} ${v.width}x${v.height} ${v.r_frame_rate} audio=${p.streams.some((s) => s.codec_type === 'audio')} ${mb(main).toFixed(1)} MB`);
const head = fs.readFileSync(main).subarray(0, 64 * 1024).toString('latin1');
gate('G6 faststart', head.indexOf('moov') >= 0 && head.indexOf('moov') < head.indexOf('mdat') || head.indexOf('mdat') < 0, `moov@${head.indexOf('moov')} mdat@${head.indexOf('mdat')}`);
const readme = path.join(dir, 'asu-simulator-demo-readme.mp4'), gif = path.join(dir, 'asu-simulator-demo.gif');
gate('G7 README MP4 < 10 MB', mb(readme) < 10, `${mb(readme).toFixed(2)} MB`);
gate('G7 GIF < 10 MB', mb(gif) < 10, `${mb(gif).toFixed(2)} MB`);
// G5: on-screen text is a small lowercase place label per shot (no sentences, no boxes), the last shot only the site address
const labels = SHOTS.map((s) => s.label);
const edit = fs.readFileSync(new URL('./edit.mjs', import.meta.url), 'utf8');
gate('G5 small place labels only', labels.every((l) => typeof l === 'string' && l.length && l === l.toLowerCase() && l.split(/\s+/).length <= 4 && !/[.!?]$/.test(l))
  && SHOTS.every((s) => !('caption' in s)) && labels.at(-1) === 'hashwnath.github.io/asu-simulator' && LABEL_PX <= 32 && !/box=1/.test(edit) && !/gblur|0xFFC627/.test(edit),
  `${LABEL_PX}px: ${[...new Set(labels)].join(' | ')}`);
// G9: per-frame mean luma from signalstats
const lumaOf = (f) => execFileSync('ffprobe', ['-v', 'error', '-f', 'lavfi', '-i', `movie=${f.replace(/\\/g, '/').replace(/:/g, '\\:')},signalstats`, '-show_entries', 'frame_tags=lavfi.signalstats.YAVG', '-of', 'csv=p=0'], { maxBuffer: 64 << 20 }).toString().trim().split('\n').map((l) => parseFloat(l.split(',')[0])).filter(Number.isFinite);
const stats = lumaOf(main);
const lo = Math.min(...stats), hi = Math.max(...stats);
gate('G9 no blank frames (YAVG 15-235)', lo >= 15 && hi <= 235, `frames=${stats.length} YAVG min ${lo.toFixed(1)} max ${hi.toFixed(1)}`);
// G9b: no one-frame flash: no frame whose mean luma is more than 40 above, or below, BOTH neighbours
const flashes = (y) => y.flatMap((v, i) => (i > 0 && i < y.length - 1 && Math.abs(v - y[i - 1]) > 40 && Math.abs(v - y[i + 1]) > 40 && Math.sign(v - y[i - 1]) === Math.sign(v - y[i + 1])) ? [i] : []);
const sq = path.join(dir, 'asu-simulator-demo-square.mp4');
for (const [label, f, y] of [['1080p', main, stats], ['square', sq], ['README MP4', readme], ['GIF', gif]]) {
  const ys = y ?? lumaOf(f);
  const fps = label === 'GIF' ? 10 : 24;
  const hits = flashes(ys);
  gate(`G9b no one-frame flash (${label})`, hits.length === 0, hits.length ? `flash at ${hits.map((i) => `${(i / fps).toFixed(3)} s (${ys[i].toFixed(0)} vs ${ys[i - 1].toFixed(0)}/${ys[i + 1].toFixed(0)})`).join(', ')}` : `frames=${ys.length}, largest one-frame spike ${Math.max(0, ...ys.map((v, i) => i > 0 && i < ys.length - 1 && Math.sign(v - ys[i - 1]) === Math.sign(v - ys[i + 1]) ? Math.min(Math.abs(v - ys[i - 1]), Math.abs(v - ys[i + 1])) : 0)).toFixed(1)} luma`);
}
fs.writeFileSync(path.join(dir, 'gates.json'), JSON.stringify(res, null, 1));
process.exit(res.every((r) => r.ok) ? 0 : 1);
