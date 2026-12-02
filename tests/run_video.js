/*
 * Runs the capture (js/track.js) and the engine (js/engine.js) on test videos made by make_test_video.py,
 * the way the page runs them on a camera, and says what a member would have seen next to the true heart rate.
 * The face finder is asked a few times a second and only tells the tracker roughly where the face is
 * (its answers for every frame are stored in the truth file by make_test_video.py); the tracker reads every frame.
 *
 * Usage: node tests/run_video.js <folder with name.y4m and name_truth.json> <name> [name ...]
 *                                [--every 1] [--skip 0] [--verbose]
 *   --every 2 reads every second camera frame (a slow device); --skip 0.2 loses a fifth of the frames at random
 */
const fs = require('fs'), path = require('path');
const y4m = require('./video_frames.js');
const E = require('../js/engine.js'), Track = require('../js/track.js');

function capture(video, truth, Track, opts) {
  opts = Object.assign({ every: 1, skip: 0, detect_ms: 150, start_s: 4, seconds: 60, bg_every: 1, seed: 7 }, opts || {});
  const W = video.W, H = video.H, T = truth.t.map(v => v * 1000);
  const tr = Track.create();
  let geo = null, lastDetectAt = -1e9, lastSeen = -1e9, began = false, t0 = null, rnd = opts.seed;
  const rand = () => { rnd = (rnd * 1664525 + 1013904223) % 4294967296; return rnd / 4294967296; };
  let buf = null, bg = null, used = 0, procMs = 0;
  const nFrames = Math.min(video.frames, T.length);
  for (let fi = 0; fi < nFrames; fi++) {
    const now = T[fi];
    if (now >= (opts.start_s + opts.seconds) * 1000) break;
    // face finder, a few times a second, smoothed as in the page
    if (now - lastDetectAt >= opts.detect_ms) {
      lastDetectAt = now;
      const f = truth.found[fi];
      if (f) {
        let x0 = f[0][0], y0 = f[0][1], x1 = f[1][0], y1 = f[1][1];
        if (x1 < x0) { const tx = x0, ty = y0; x0 = x1; y0 = y1; x1 = tx; y1 = ty; }
        const d = Math.hypot(x1 - x0, y1 - y0), m = { ex: (x0 + x1) / 2, ey: (y0 + y1) / 2, d };
        if (!geo || now - lastSeen > 1500) geo = Object.assign({ t: now }, m);
        else { const a = 1 - Math.exp(-(now - geo.t) / 400); geo.ex += a * (m.ex - geo.ex); geo.ey += a * (m.ey - geo.ey); geo.d += a * (m.d - geo.d); geo.t = now; }
        lastSeen = now; tr.aim(geo);
      }
    }
    if (fi % opts.every !== 0) continue;
    if (opts.skip && rand() < opts.skip) continue;
    const w = tr.window();
    if (!w) continue;
    if (!began && now >= opts.start_s * 1000) { tr.begin(opts.seconds); began = true; t0 = now; }
    video.load(fi);
    let x0 = Math.max(0, Math.floor(w.x)), y0 = Math.max(0, Math.floor(w.y));
    let x1 = Math.min(W, Math.ceil(w.x + w.w)), y1 = Math.min(H, Math.ceil(w.y + w.h));
    const bw = x1 - x0, bh = y1 - y0;
    if (bw < 8 || bh < 8) continue;
    if (!buf || buf.length < bw * bh * 4) buf = new Uint8ClampedArray(bw * bh * 4);
    video.rgba(x0, y0, bw, bh, buf);
    if (used % opts.bg_every === 0) {
      const b1 = video.areaMean(W * 0.02, H * 0.02, W * 0.14, H * 0.10), b2 = video.areaMean(W * 0.84, H * 0.02, W * 0.14, H * 0.10);
      bg = [(b1[0] + b2[0]) / 2, (b1[1] + b2[1]) / 2, (b1[2] + b2[2]) / 2];
    } else bg = null;
    const c0 = process.hrtime.bigint();
    tr.frame(now, buf, bw, bh, w.x - x0, w.y - y0, w.k, W, H, bg);
    procMs += Number(process.hrtime.bigint() - c0) / 1e6; used++;
  }
  const rec = tr.end();
  return toScan(rec, { width: W, height: H, fps_reported: video.fps, proc_ms: used ? procMs / used : 0 });
}

// the tracker's record in the form the engine takes
function toScan(rec, meta) {
  const n = rec.frames, t = new Array(n), bg = new Array(n), pos = new Array(n), ok = new Array(n);
  let lastBg = null;
  for (let i = 0; i < n; i++) if (rec.bgSeen[i]) { lastBg = [rec.bg[i * 3], rec.bg[i * 3 + 1], rec.bg[i * 3 + 2]]; break; }
  for (let i = 0; i < n; i++) {
    t[i] = Math.round((rec.t[i] - rec.t[0]) * 100) / 100;
    if (rec.bgSeen[i]) lastBg = [rec.bg[i * 3], rec.bg[i * 3 + 1], rec.bg[i * 3 + 2]];
    bg[i] = lastBg || [0, 0, 0];
    pos[i] = [rec.pos[i * 3], rec.pos[i * 3 + 1], rec.pos[i * 3 + 2]];
    ok[i] = rec.ok[i];
  }
  return { t, bg, pos, ok, cells: { count: rec.cell_count, data: rec.cells, ok: rec.cellOk, layout: rec.layout }, fit: rec.fit,
           meta: Object.assign({ frames: n, frame_clock: 'camera capture time', frames_missed_by_page: 0, tracking: 'Face detector', camera_label: 'test video', restarts: rec.restarts }, meta || {}) };
}


const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); if (i < 0) return d; const v = args[i + 1]; args.splice(i, 2); return v; };
const flag = n => { const i = args.indexOf(n); if (i < 0) return false; args.splice(i, 1); return true; };
const every = +opt('--every', '1'), skip = +opt('--skip', '0'), verbose = flag('--verbose');
const dir = args[0], names = args.slice(1);
for (const name of names) {
  const truth = JSON.parse(fs.readFileSync(path.join(dir, name + '_truth.json')));
  const video = y4m.open(path.join(dir, name + '.y4m'));
  const scan = capture(video, truth, Track, { every, skip });
  video.close();
  const r = E.analyze(scan), q = r.quality || {};
  const i0 = truth.t.findIndex(v => v >= 4), i1 = truth.t.findIndex(v => v >= 64);
  const part = truth.hr.slice(i0, i1 < 0 ? undefined : i1), hr = part.reduce((a, b) => a + b, 0) / part.length;
  const shown = r.heart_rate != null ? r.heart_rate : null;
  console.log(name + ' [' + truth.kind + ', pulse ' + truth.pulse_green_pct + '% of skin level] true heart rate ' + hr.toFixed(1) + ' | frames read ' + scan.t.length +
    ' | ' + (r.ok ? 'reading ' + shown + ' (' + r.grade + ', off by ' + Math.abs(shown - hr).toFixed(1) + ')' : 'no reading (' + r.reason + ', best guess ' + r.hr_unconfirmed + ')') +
    ' | margin ' + (q.margin != null ? (+q.margin).toFixed(2) : '-') + ', readings agreeing ' + q.readings_agree + ', skin sets agreeing ' + q.areas_agree +
    ' | cells used ' + (r.cells ? r.cells.used + ' of ' + r.cells.cells : '-') + ' | tracker ' + scan.meta.proc_ms.toFixed(2) + ' ms a frame');
  if (verbose && r.cells) { console.log('   share of each cell, %: ' + JSON.stringify(r.cells.weight)); console.log('   colour noise of each cell (hundredths of a percent): ' + JSON.stringify(r.cells.noise)); }
}
