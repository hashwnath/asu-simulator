# Demo video capture

Scripted, repeatable capture of the 25 to 30 s highlight video. No screen recording: every frame is
rendered with a fixed 1/30 s step (`?step=1`), read from the WebGL canvas and saved as JPEG, so the
result is the same on a laptop GPU or on software WebGL (SwiftShader) in a container.

```bash
npm run build && npx vite preview --port 4173 --strictPort &
node scripts/demo/record.mjs --out demo-out --size 1280x720            # all shots (shots.mjs)
node scripts/demo/record.mjs --out demo-out --only fly,palmwalk         # re-record some shots
node scripts/demo/edit.mjs --in demo-out --out demo-out/final           # ffmpeg cut, captions, end card
node scripts/demo/gates.mjs demo-out/final                              # check length, codec, size, blank frames
```

- `shots.mjs`: the shot list (place, time of day, camera move, caption, length).
- `record.mjs`: drives the sim through `window.__asu` and `window.__asuDebug` (`?capture=1`).
- `edit.mjs`: writes `asu-simulator-demo-1080p.mp4` (16:9), `-square.mp4` (1:1 feed), `-readme.mp4` (<10 MB) and a short GIF.
- `bench.mjs`: seconds per frame at each quality tier, to size a render.

On software WebGL a 1280x720 frame takes about 6 s (about 3 to 4 s each with two recorders in parallel),
so a full take is roughly 40 minutes. A real GPU browser is much faster.

On a machine with a GPU, add `GPU=1` to use the installed Google Chrome in a visible window
(`GPU=1 node scripts/demo/record.mjs --out demo-out --size 1920x1080`). `SIM_URL` points at another
server (default `http://localhost:4173/`).
