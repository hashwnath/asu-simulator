#!/usr/bin/env node
/**
 * Cut the recorded frames into the demo videos (needs ffmpeg with libx264 and drawtext).
 *   node scripts/demo/edit.mjs --in demo-out --out demo-out/final [--font /path/Inter-Bold.otf]
 * Writes: asu-simulator-demo-1080p.mp4 (16:9 LinkedIn/README), asu-simulator-demo-square.mp4 (1:1 feed),
 *         asu-simulator-demo-readme.mp4 (<10 MB), asu-simulator-demo.gif (short loop, <10 MB).
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SHOTS, FPS } from './shots.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const inDir = path.resolve(arg('--in', 'demo-out'));
const out = path.resolve(arg('--out', path.join(inDir, 'final')));
const font = arg('--font', ['/usr/share/fonts/opentype/inter/Inter-Bold.otf', '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/Library/Fonts/Arial Bold.ttf', 'C:/Windows/Fonts/arialbd.ttf'].find((f) => fs.existsSync(f)));
const fontReg = arg('--font-regular', ['/usr/share/fonts/opentype/inter/Inter-Medium.otf', '/System/Library/Fonts/Supplemental/Arial.ttf', '/Library/Fonts/Arial.ttf', 'C:/Windows/Fonts/arial.ttf', font].find((f) => f && fs.existsSync(f)));
fs.mkdirSync(out, { recursive: true });
const tmp = path.join(out, 'tmp');
fs.mkdirSync(tmp, { recursive: true });
const ff = (args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
const esc = (p) => p.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
const X264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-preset', 'slow', '-movflags', '+faststart', '-an'];

// 1. one clip per shot, upscaled to 1080p, caption in the lower third
const parts = [];
let prevCaption = null;
for (const s of SHOTS) {
  const dir = path.join(inDir, 'frames', s.name);
  if (!fs.existsSync(dir)) throw new Error('missing frames for ' + s.name);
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
  ff(['-framerate', String(FPS), '-i', path.join(dir, '%04d.jpg'), '-vf', vf, '-r', String(FPS), ...X264, '-crf', '16', clip]);
  parts.push(clip);
}

// 2. end card: a golden-hour frame (the Old Main orbit's last), blurred and darkened, with the title and how to play
const lastShot = SHOTS.find((s) => s.name === 'oldmain') ? 'oldmain' : SHOTS[SHOTS.length - 1].name;
const lastFrames = fs.readdirSync(path.join(inDir, 'frames', lastShot)).sort();
const lastJpg = path.join(inDir, 'frames', lastShot, lastFrames[lastFrames.length - 1]);
const t1 = path.join(tmp, 'end1.txt'), t2 = path.join(tmp, 'end2.txt'), t3 = path.join(tmp, 'end3.txt');
fs.writeFileSync(t1, 'ASU Simulator');
fs.writeFileSync(t2, 'Play free in your browser');
fs.writeFileSync(t3, 'Walk  ·  Run  ·  Fly  ·  Hike  ·  Day to night');
const endSec = 2.5;
const endVf = [
  'scale=1920:1080:flags=lanczos', 'gblur=sigma=18', 'eq=brightness=-0.12:saturation=1.1',
  `drawtext=fontfile='${esc(font)}':textfile='${esc(t1)}':fontsize=120:fontcolor=0xFFC627:x=(w-text_w)/2:y=h/2-150:alpha='min(1,t/0.3)'`,
  `drawtext=fontfile='${esc(fontReg)}':textfile='${esc(t2)}':fontsize=62:fontcolor=white:x=(w-text_w)/2:y=h/2+10:alpha='min(1,max(0,(t-0.2)/0.3))'`,
  `drawtext=fontfile='${esc(fontReg)}':textfile='${esc(t3)}':fontsize=40:fontcolor=white@0.85:x=(w-text_w)/2:y=h/2+110:alpha='min(1,max(0,(t-0.4)/0.3))'`,
].join(',');
const end = path.join(tmp, 'end.mp4');
ff(['-loop', '1', '-framerate', String(FPS), '-t', String(endSec), '-i', lastJpg, '-vf', endVf, '-r', String(FPS), ...X264, '-crf', '16', end]);
parts.push(end);

// 3. join (hard cuts)
const list = path.join(tmp, 'list.txt');
fs.writeFileSync(list, parts.map((p) => `file '${p}'`).join('\n'));
const joined = path.join(tmp, 'joined.mp4');
ff(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);

const main = path.join(out, 'asu-simulator-demo-1080p.mp4');
ff(['-i', joined, ...X264, '-crf', '21', '-maxrate', '7M', '-bufsize', '14M', main]); // < 30 MB so it attaches in chat
// 1:1 for the LinkedIn mobile feed: the 16:9 picture in the middle, title above
const sq = path.join(out, 'asu-simulator-demo-square.mp4');
const tt = path.join(tmp, 'sqtitle.txt');
fs.writeFileSync(tt, 'ASU Tempe, playable in your browser');
ff(['-i', joined, '-vf', [
  'scale=1080:608:flags=lanczos', 'pad=1080:1080:0:236:color=0x1a0a10',
  `drawtext=fontfile='${esc(font)}':textfile='${esc(tt)}':fontsize=52:fontcolor=0xFFC627:x=(w-text_w)/2:y=110`,
].join(','), ...X264, '-crf', '21', sq]);
// README: 1280x720, under 10 MB (GitHub free-plan video limit)
const readme = path.join(out, 'asu-simulator-demo-readme.mp4');
ff(['-i', joined, '-vf', 'scale=1280:720:flags=lanczos', ...X264, '-crf', '26', '-maxrate', '2500k', '-bufsize', '5000k', readme]);
// GIF: the first 7 s (fly, run), 640 px, 10 fps, under 10 MB
const gif = path.join(out, 'asu-simulator-demo.gif');
ff(['-t', '7', '-i', joined, '-vf', 'fps=10,scale=640:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', '-loop', '0', gif]);

for (const f of [main, sq, readme, gif]) console.log(path.basename(f), (fs.statSync(f).size / 1e6).toFixed(2), 'MB');
