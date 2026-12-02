/*
 * Fast test bench for the engine: makes the 36 cell signals of a scan directly (no video), with noise of the
 * size measured on the realistic test videos after the new capture, and a pulse of chosen size (or none).
 * Thousands of scans a minute, so the rules for showing or withholding a reading can be checked for
 *   - readings shown when there is no pulse at all (must be none),
 *   - how often and how exactly a weak pulse is read,
 *   - how often a breathing rate is given and how far it is from the true one, and
 *   - from what pulse size on the variation readings (SDNN) are measured, and how far they are from the truth.
 *
 * makeScan({ A: 0.06, hr: 72, seed: 1, ... }) -> { scan, truth }
 *   A        pulse size in green, % of skin level (0 = no pulse)
 *   hr       mean heart rate; drift: bpm lost over the minute (after exercise), default 0
 *   noise    1 = as measured; 1.5 = half as much again ...
 *   drop     share of frames lost at random
 *   motion   size of movement artefacts (1 = as in the test videos)
 *   broad    true = light wobble and movement without pure tones (used for the variation readings)
 */
function rng(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const u = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return (s + 0.5) / 4294967296; };
  const n = () => { let a = u(), b = u(); return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b); };
  return { u, n };
}
// random signal with rhythm between f1 and f2 only, unit swing (sum of many sines with random phase)
function bandNoise(R, t, f1, f2, k) {
  const comps = []; k = k || 24;
  for (let i = 0; i < k; i++) comps.push([f1 + (f2 - f1) * R.u(), 2 * Math.PI * R.u(), 0.5 + R.u()]);
  let norm = 0; comps.forEach(c => { norm += c[2] * c[2] / 2; }); norm = Math.sqrt(norm);
  return t.map(tt => { let s = 0; for (const c of comps) s += c[2] * Math.sin(2 * Math.PI * c[0] * tt + c[1]); return s / norm; });
}
function ar1(R, n, rho, sigma) {
  const out = new Float64Array(n), mix = Math.sqrt(1 - rho * rho); let v = R.n() * sigma;
  for (let i = 0; i < n; i++) { v = rho * v + mix * sigma * R.n(); out[i] = v; }
  return out;
}

function makeScan(o) {
  o = Object.assign({ A: 0.06, hr: 72, drift: 0, seconds: 60, fps: 30, seed: 1, noise: 1, drop: 0.02, motion: 1, wander: 1.6, nonSkin: 7, flicker: 0.3, common: 0.10 }, o || {});
  const R = rng(o.seed), NC = 36;
  // frame times: even, a little jitter, some frames lost
  const tAll = []; for (let i = 0; i < Math.round(o.seconds * o.fps); i++) tAll.push(i / o.fps + 0.0005 * R.n());
  const t = tAll.filter((_, i) => i === 0 || R.u() >= o.drop), n = t.length;
  // heart: slow wander, breathing swing, optional steady fall (after exercise)
  const wander = bandNoise(R, t, 0.01, 0.08, 8), breathHz = 0.2 + 0.12 * R.u(), bph = 2 * Math.PI * R.u();
  const hr = t.map((tt, i) => o.hr + o.drift * (0.5 - tt / o.seconds) + o.wander * wander[i] + 1.2 * Math.sin(2 * Math.PI * breathHz * tt + bph));
  const phase = new Float64Array(n); let ph = 2 * Math.PI * R.u();
  for (let i = 0; i < n; i++) { if (i) ph += 2 * Math.PI * (hr[i] / 60) * (t[i] - t[i - 1]); phase[i] = ph; }
  const beats = []; { let k = Math.ceil(phase[0] / (2 * Math.PI)); for (let i = 1; i < n; i++) while (2 * Math.PI * k <= phase[i]) { const f = (2 * Math.PI * k - phase[i - 1]) / (phase[i] - phase[i - 1]); beats.push(t[i - 1] + f * (t[i] - t[i - 1])); k++; } }
  const PV = [0.33 / 0.77, 1, 0.53 / 0.77];
  // shared things: light wobble, flicker, movement
  // (o.broad: light wobble and movement made of 240 tones each in place of 20 and 6. A few pure tones are the
  //  hardest case for the heart rate, because a tone looks like a pulse, so that stays the default. Real
  //  movement has no pure tones, and for timing single beats a tone next to the pulse is not a fair test.)
  const common = bandNoise(R, t, 0.3, 3.0, o.broad ? 240 : 20), slow = bandNoise(R, t, 0.02, 0.25, 8);
  const flickF = 10.09, flickPh = 2 * Math.PI * R.u();
  const mx = bandNoise(R, t, 0.6, 3.5, o.broad ? 240 : 6), my = bandNoise(R, t, 0.6, 3.5, o.broad ? 240 : 6), breath = t.map(tt => Math.sin(2 * Math.PI * breathHz * tt + bph + 1));
  // cells
  const data = new Float32Array(n * NC * 3), okc = new Uint8Array(n * NC).fill(1);
  const nonSkin = new Set(); while (nonSkin.size < o.nonSkin) nonSkin.add(Math.floor(R.u() * NC));
  for (let c = 0; c < NC; c++) {
    const hair = nonSkin.has(c) && R.u() < 0.6, wall = nonSkin.has(c) && !hair;
    const lum = hair ? 18 + 30 * R.u() : wall ? 170 + 50 * R.u() : 70 + 80 * R.u();
    const r = hair ? 0.35 + 0.02 * R.n() : wall ? 0.335 + 0.006 * R.n() : 0.42 + 0.012 * R.n(), g = hair ? 0.33 : wall ? 0.335 : 0.32 + 0.006 * R.n();
    const lvl = [3 * lum * r / (0.299 * 3 * r + 0.587 * 3 * g + 0.114 * 3 * (1 - r - g)), 0, 0]; lvl[1] = lvl[0] * g / r; lvl[2] = lvl[0] * (1 - r - g) / r;
    const s = (0.85 + 0.55 * R.u() * R.u() * 2) * o.noise * (hair ? 1.6 : wall ? 0.35 : 1) * Math.sqrt(110 / Math.max(lum, 30)) * (hair ? 0.7 : 1);
    const nL = ar1(R, n, 0.45, 0.0040 * s), n1 = ar1(R, n, 0.45, 0.0042 * s), n2 = ar1(R, n, 0.45, 0.0038 * s);
    const gain = hair || wall ? 0 : 0.7 + 0.6 * R.u(), delay = 0.02 * R.n();
    const kLx = 0.0010 * R.n() * o.motion, kLy = 0.0010 * R.n() * o.motion, k1 = 0.00022 * R.n() * o.motion, k2 = 0.00012 * R.n() * o.motion, kB = 0.0015 * R.n() * o.motion;
    for (let i = 0; i < n; i++) {
      const ph2 = phase[i] - 2 * Math.PI * (hr[i] / 60) * delay;
      const pulse = -(Math.cos(ph2) + 0.30 * Math.cos(2 * ph2 + 0.6) + 0.10 * Math.cos(3 * ph2 + 1.1)) * (o.A / 100) * gain;
      const mot = kLx * mx[i] + kLy * my[i] + kB * breath[i];
      const L = nL[i] + (wall ? 1 : 1) * ((o.common / 100) * common[i] + 0.004 * slow[i] + (o.flicker / 100) * Math.sin(2 * Math.PI * flickF * t[i] + flickPh)) + mot;
      const a1 = n1[i] + k1 * (mx[i] + 0.5 * my[i]), a2 = n2[i] + k2 * (my[i] - 0.5 * mx[i]);
      const o3 = (i * NC + c) * 3;
      data[o3] = lvl[0] * (1 + L + a1 - 0.5 * a2 + pulse * PV[0]);
      data[o3 + 1] = lvl[1] * (1 + L + a2 + pulse * PV[1]);
      data[o3 + 2] = lvl[2] * (1 + L - a1 - 0.5 * a2 + pulse * PV[2]);
    }
  }
  // Where the face is and how big, as the tracker reports it. Sized after the real scans of 2026-12-02, in
  // percent of the width of the face over 0.08 to 0.5 Hz:
  //   slow drift with no rhythm    side to side 0.25 to 0.55, up and down 0.10 to 0.22, size 0.03 to 0.06
  //                                (stronger at the slow end, as measured: power falling with frequency to the
  //                                power 2.2, 2.0 and 1.0)
  //   breathing                    a swing of the size of 0.03 to 0.12 in 85 of 100 scans (none in the others),
  //                                and a smaller one up and down; the pace wanders a little, as breathing does
  // (Until version 2.1 of this bench the drift was a sum of 8 pure tones, which no head does.)
  const M = rng(o.seed * 31 + 17), FW = 220;
  function driftOf(slope, pct) {
    const comps = []; let inBand = 0;
    for (let i = 0; i < 240; i++) { const f = 0.01 + 0.89 * M.u(), a = Math.pow(f, -slope / 2); comps.push([f, 2 * Math.PI * M.u(), a]); if (f >= 0.08 && f <= 0.5) inBand += a * a / 2; }
    const k = (pct / 100) / Math.sqrt(inBand);
    return t.map(tt => { let v = 0; for (const c of comps) v += c[2] * Math.sin(2 * Math.PI * c[0] * tt + c[1]); return v * k; });
  }
  const xs = driftOf(2.2, (0.25 + 0.30 * M.u()) * o.motion), ys = driftOf(2.0, (0.10 + 0.12 * M.u()) * o.motion), ss = driftOf(1.0, 0.03 + 0.03 * M.u());
  const pace = bandNoise(M, t, 0.01, 0.05, 6), breathes = M.u() < 0.85;
  const bSize = breathes ? Math.SQRT2 * (0.03 + 0.09 * M.u()) / 100 : 0, bUp = breathes ? Math.SQRT2 * 0.06 * M.u() / 100 : 0;
  const pos = t.map((tt, i) => { const b = Math.sin(2 * Math.PI * breathHz * tt + bph + 1 + 0.6 * pace[i]);
    return [320 + FW * xs[i] + 0.15 * mx[i], 220 + FW * (ys[i] + bUp * b) + 0.15 * my[i], FW * (1 + ss[i] + bSize * b)]; });
  const bg = t.map((tt, i) => { const v = 215 * (1 + (o.common / 100) * common[i] + 0.004 * slow[i] + (o.flicker / 100) * Math.sin(2 * Math.PI * flickF * tt + flickPh) + 0.0004 * R.n()); return [v, v * 0.99, v * 0.92]; });
  const meanHr = hr.reduce((a, b) => a + b, 0) / n;
  return { scan: { t: t.map(v => Math.round((v - t[0]) * 100000) / 100), cells: { count: NC, data, ok: okc }, pos, ok: new Array(n).fill(1), bg, meta: {} },
           truth: { hr: meanHr, hr_start: hr.slice(0, Math.round(n / 6)).reduce((a, b) => a + b, 0) / Math.round(n / 6), beats, breath: breathHz * 60, breath_seen: breathes, breath_size_pct: 100 * bSize / Math.SQRT2 } };
}

module.exports = { makeScan };

if (require.main === module) {
  // node tests/signal_bench.js <engine.js> [--n 100] [--A 0,0.04,0.06,0.1] [--opts '{"window_s":20}'] [--noise 1] [--drift 0] [--motion 1] [--broad] [--seconds 60]
  const path = require('path'), args = process.argv.slice(2);
  const opt = (nm, d) => { const i = args.indexOf(nm); return i < 0 ? d : args[i + 1]; };
  const E = require(path.resolve(args[0])), N = +opt('--n', '100'), As = opt('--A', '0,0.04,0.06,0.1').split(',').map(Number);
  const eopts = JSON.parse(opt('--opts', '{}')), noise = +opt('--noise', '1'), drift = +opt('--drift', '0'), motion = +opt('--motion', '1'), seed0 = +opt('--seed', '1000'), broad = args.includes('--broad'), seconds = +opt('--seconds', '60');
  console.log('engine ' + E.version + ' options ' + JSON.stringify(eopts) + ' | noise x' + noise + ' | movement x' + motion + (seconds !== 60 ? ' | scans of ' + seconds + ' seconds' : '') + (drift ? ' | heart rate falling ' + drift + ' bpm over the minute' : ''));
  const dump = opt('--dump', ''), rowsOut = ['A,seed,true_hr,ok,grade,hr,strength,margin,votes,areas,v1,v2,v3,err,edge,gap,timing'];
  for (const A of As) {
    let shown = 0, high = 0, errs = [], wrong3 = 0, wrong5 = 0, strengths = [], margins = [], t0 = Date.now(), unc = [];
    let brShown = 0, brErr = [], brNone = 0, brCould = 0, sdShown = 0, sdErr = [], rmShown = 0, rmErr = [], terr = [];
    for (let k = 0; k < N; k++) {
      const R = rng(seed0 + k), hr0 = 48 + 70 * R.u();
      const { scan, truth } = makeScan({ A, hr: hr0, seed: seed0 * 7 + k, noise, drift, motion, broad, seconds });
      const r = E.analyze(scan, eopts), q = r.quality || {};
      if (q.strength_db != null) { strengths.push(q.strength_db); margins.push(q.margin); }
      { const h = r.heart_rate != null ? r.heart_rate : r.hr_unconfirmed; rowsOut.push([A, seed0 + k, truth.hr.toFixed(2), r.ok ? 1 : 0, r.grade, h != null ? h : '', q.strength_db, q.margin, q.readings_agree, q.areas_agree, q.vote_pos, q.vote_chrom, q.vote_green, h != null ? Math.abs(h - truth.hr).toFixed(2) : '', q.at_edge ? 1 : 0, q.beat_gap_bpm, q.beat_timing_error_ms].join(',')); }
      if (r.ok) { shown++; if (r.grade === 'High') high++; const e = Math.abs(r.heart_rate - truth.hr); errs.push(e); if (e > 3) wrong3++; if (e > 5) wrong5++; }
      if (r.ok && r.breathing && r.breathing.ok) { brShown++; brErr.push(Math.abs(r.breathing.rate - truth.breath)); if (!truth.breath_seen) brNone++; }
      if (r.ok && truth.breath_seen) brCould++;
      if (r.ok && q.beat_timing_error_ms != null) terr.push(q.beat_timing_error_ms);
      if (r.ok && r.hrv) {
        // the true variation, from the true beat times
        const g = []; for (let i = 1; i < truth.beats.length; i++) g.push(1000 * (truth.beats[i] - truth.beats[i - 1]));
        const m = g.reduce((a, b) => a + b, 0) / g.length, sd = Math.sqrt(g.reduce((a, b) => a + (b - m) * (b - m), 0) / (g.length - 1));
        let d2 = 0; for (let i = 1; i < g.length; i++) d2 += (g[i] - g[i - 1]) * (g[i] - g[i - 1]);
        sdShown++; sdErr.push(Math.abs(r.hrv.sdnn_ms - sd));
        if (r.hrv.rmssd_ms != null) { rmShown++; rmErr.push(Math.abs(r.hrv.rmssd_ms - Math.sqrt(d2 / (g.length - 1)))); }
      }
      else if (r.hr_unconfirmed != null) unc.push(Math.abs(r.hr_unconfirmed - truth.hr) <= 3 ? 1 : 0);
    }
    errs.sort((a, b) => a - b); strengths.sort((a, b) => a - b); margins.sort((a, b) => a - b);
    const med = a => a.length ? a[a.length >> 1] : NaN, pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : NaN;
    console.log('  pulse ' + A.toFixed(2) + '%: reading shown ' + shown + ' of ' + N + ' (High ' + high + ')' +
      (shown ? ' | typical error ' + med(errs).toFixed(2) + ', 95 in 100 within ' + pct(errs, 0.95).toFixed(1) + ', worst ' + errs[errs.length - 1].toFixed(1) + ' | more than 3 bpm off: ' + wrong3 + ', more than 5: ' + wrong5 : '') +
      ' | strength median ' + med(strengths) + ' (top 5%: ' + pct(strengths, 0.95) + ') margin median ' + med(margins).toFixed(2) + ' (top 5%: ' + pct(margins, 0.95).toFixed(2) + ')' +
      (unc.length ? ' | of those withheld, best guess within 3 bpm: ' + unc.reduce((a, b) => a + b, 0) + ' of ' + unc.length : '') + ' (' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
    brErr.sort((a, b) => a - b); sdErr.sort((a, b) => a - b); rmErr.sort((a, b) => a - b); terr.sort((a, b) => a - b);
    console.log('      breathing given ' + brShown + ' (' + brCould + ' scans with a reading had a breathing movement to find)' + (brShown ? ', more than 1.5 a minute off: ' + brErr.filter(e => e > 1.5).length + ', given where there was no breathing movement: ' + brNone + ', worst ' + brErr[brErr.length - 1].toFixed(1) : '') +
      ' | beat timing error, middle scan: ' + (terr.length ? med(terr).toFixed(0) + ' ms' : 'none') +
      ' | SDNN measured ' + sdShown + (sdShown ? ', typical error ' + med(sdErr).toFixed(1) + ' ms, worst ' + sdErr[sdErr.length - 1].toFixed(1) : '') +
      ' | RMSSD measured ' + rmShown + (rmShown ? ', typical error ' + med(rmErr).toFixed(1) + ' ms, worst ' + rmErr[rmErr.length - 1].toFixed(1) : ''));
  }
  if (dump) require('fs').writeFileSync(dump, rowsOut.join('\n') + '\n');
}
