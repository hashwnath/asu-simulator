#!/usr/bin/env node
/**
 * Cut the recorded frames into the demo videos (needs ffmpeg with libx264 and drawtext).
 *   node scripts/demo/edit.mjs --in demo-out --out demo-out/final [--font /path/Inter-Bold.otf]
 * Writes: asu-simulator-demo-1080p.mp4 (16:9 LinkedIn/README), asu-simulator-demo-square.mp4 (1:1 feed),
 *         asu-simulator-demo-readme.mp4 (<10 MB), asu-simulator-demo.gif (short loop, <10 MB).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { SHOTS, FPS } from './shots.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const inDir = path.resolve(arg('--in', 'demo-out'));
const out = path.resolve(arg('--out', path.join(inDir, 'final')));
const font = arg('--font', ['/usr/share/fonts/opentype/inter/Inter-Bold.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/Library/Fonts/Arial Bold.ttf', 'C:/Windows/Fonts/arialbd.ttf'].find((f) => fs.existsSync(f)));
const fontReg = arg('--font-regular', ['/usr/share/fonts/opentype/inter/Inter-Medium.otf', '/System/Library/Fonts/Supplemental/Arial.ttf', '/Library/Fonts/Arial.ttf', 'C:/Windows/Fonts/arial.ttf', font].find((f) => f && fs.existsSync(f)));
fs.mkdirSync(out, { recursive: true });
const tmp = path.join(out, 'tmp');
fs.mkdirSync(tmp, { recursive: true });
const ffa = (args) => promisify(execFile)('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { maxBuffer: 64 << 20 });
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
const esc = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
const X264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-preset', 'slow', '-movflags', '+faststart', '-an'];

// 0. deflash: the software renderer sometimes hands back one washed-out white frame. Find any frame whose
//    mean brightness jumps more than FLASH_LUMA above (or below) BOTH neighbours, and replace it with a copy
//    of the previous frame (the next one at a shot's start). The gate check fails on any left over.
const FLASH_LUMA = 40;
function lumas(dir) {
  const txt = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, '%04d.jpg'),
    '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  return txt.split('\n').filter((l) => l.includes('YAVG=')).map((l) => parseFloat(l.split('=')[1]));
}
const repaired = [];
function deflash(name, dir) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.jpg')).sort();
  const y = lumas(dir);
  if (y.length !== files.length) throw new Error(`luma count mismatch for ${name}`);
  const bad = new Set();
  for (let i = 0; i < y.length; i++) {
    const n = [y[i - 1], y[i + 1]].filter((v) => v !== undefined);
    if (n.length && n.every((v) => Math.abs(y[i] - v) > FLASH_LUMA) && (n.length === 2 ? Math.sign(y[i] - n[0]) === Math.sign(y[i] - n[1]) : true)) bad.add(i);
  }
  const clean = path.join(tmp, 'clean', name);
  fs.rmSync(clean, { recursive: true, force: true });
  fs.mkdirSync(clean, { recursive: true });
  files.forEach((f, i) => {
    const dst = path.join(clean, String(i).padStart(4, '0') + '.jpg');
    if (!bad.has(i)) { fs.copyFileSync(path.join(dir, f), dst); return; }
    const prev = i > 0 && !bad.has(i - 1) ? path.join(dir, files[i - 1]) : null;
    const next = i < files.length - 1 && !bad.has(i + 1) ? path.join(dir, files[i + 1]) : null;
    fs.copyFileSync(prev ?? next ?? path.join(dir, f), dst); // hold the neighbouring frame
    repaired.push(`${name}/${f} (${y[i].toFixed(0)} vs ${[y[i - 1], y[i + 1]].filter((v) => v !== undefined).map((v) => v.toFixed(0)).join('/')})`);
  });
  return clean;
}

// 1. one clip per shot, upscaled to 1080p, caption in the lower third
const parts = [], jobs = [];
let prevCaption = null;
for (const s of SHOTS) {
  const dir = path.join(inDir, 'frames', s.name);
  if (!fs.existsSync(dir)) throw new Error('missing frames for ' + s.name);
  const src = deflash(s.name, dir);
  const txt = path.join(tmp, `${s.name}.txt`);
  fs.writeFileSync(txt, s.caption);
  // a caption carried over from the previous shot stays up without fading in again
  const fadeIn = s.caption === prevCaption ? '1' : 'min(1,t/0.25)';
  prevCaption = s.caption;
  const vf = [
    'scale=1920:1080:flags=lanczos', 'unsharp=5:5:0.6',
    `drawtext=fontfile='${esc(font)}':textfile='${esc(txt)}':fontsize=58:fontcolor=white:alpha='${fadeIn}':` +
      `box=1:boxcolor=0x000000@0.55:boxborderw=22:x=(w-text_w)/2:y=h-text_h-110`,
  ].join(',');
  const clip = path.join(tmp, `${s.name}.mp4`);
  jobs.push(ffa(['-framerate', String(FPS), '-i', path.join(src, '%04d.jpg'), '-vf', vf, '-r', String(FPS), ...X264, '-crf', '16', clip]));
  parts.push(clip);
}

console.log(repaired.length ? `deflash: repaired ${repaired.length} frame(s): ${repaired.join(', ')}` : 'deflash: no flash frames');
fs.writeFileSync(path.join(out, 'deflash.json'), JSON.stringify({ thresholdLuma: FLASH_LUMA, repaired }, null, 2));
// 2. no title card: the last shot (the summit push-out) carries the URL as its caption

await Promise.all(jobs);
// 3. join (hard cuts)
const list = path.join(tmp, 'list.txt');
fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
const joined = path.join(tmp, 'joined.mp4');
ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);

const main = path.join(out, 'asu-simulator-demo-1080p.mp4');
const jMain = ffa(['-i', joined, ...X264, '-crf', '21', '-maxrate', '7M', '-bufsize', '14M', main]); // < 30 MB so it attaches in chat
// 1:1 for the LinkedIn mobile feed: the 16:9 picture in the middle, title above
const sq = path.join(out, 'asu-simulator-demo-square.mp4');
const tt = path.join(tmp, 'sqtitle.txt');
fs.writeFileSync(tt, 'ASU Tempe, playable in your browser');
const jSq = ffa(['-i', joined, '-vf', [
  'scale=1080:608:flags=lanczos', 'pad=1080:1080:0:236:color=0x1a0a10',
  `drawtext=fontfile='${esc(font)}':textfile='${esc(tt)}':fontsize=52:fontcolor=0xFFC627:x=(w-text_w)/2:y=110`,
].join(','), ...X264, '-crf', '21', sq]);
// README: 1280x720, under 10 MB (GitHub free-plan video limit)
const readme = path.join(out, 'asu-simulator-demo-readme.mp4');
const jReadme = ffa(['-i', joined, '-vf', 'scale=1280:720:flags=lanczos', ...X264, '-crf', '26', '-maxrate', '2500k', '-bufsize', '5000k', readme]);
// GIF: the first 7 s (fly, run), 640 px, 10 fps, under 10 MB
const gif = path.join(out, 'asu-simulator-demo.gif');
const jGif = ffa(['-t', '7', '-i', joined, '-vf', 'fps=10,scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', '-loop', '0', gif]);

await Promise.all([jMain, jSq, jReadme, jGif]);
for (const f of [main, sq, readme, gif]) console.log(path.basename(f), (fs.statSync(f).size / 1e6).toFixed(2), 'MB');
