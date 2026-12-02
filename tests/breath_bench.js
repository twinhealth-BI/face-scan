/*
 * Test bench for the breathing rate: makes the four signs of breathing directly (no video, no pulse), with
 * drift of the size measured on the real scans of 2026-12-02, with or without breathing, and gives them to
 * the engine's own breathing step. A scan takes 5 ms, so the rule can be checked on tens of thousands:
 *   - how often a rate is given when there is no breathing in any sign (must be rare),
 *   - how often a rate is given when there is breathing, and how far it is from the breaths counted.
 *
 * Usage: node tests/breath_bench.js js/engine.js [--n 20000] [--nb 6000] [--seed 600000]
 *   --n   scans for each case without breathing, --nb scans for each case with breathing
 *
 * What a made-up scan holds (60 seconds, 30 values a second)
 *   face size            drift, plus the breathing swing
 *   head rise and fall   drift, plus a smaller breathing swing
 *   brightness           drift, plus a small breathing swing
 *   heartbeats           a steady rate with slow wander, a breathing swing of the gaps, and an error in
 *                        timing each beat of 10 to 100 ms
 * Drift = random movement with no rhythm, stronger at the slow end (power falling with frequency to the
 * power 1 for size, 2 for rise and fall, 1.5 for brightness), in percent of the width of the face over
 * 0.08 to 0.5 Hz: size 0.03 to 0.06, rise and fall 0.10 to 0.22.
 * Breathing = breath by breath: the pace is 12 to 19.2 a minute and wanders slowly by 6%; each breath is
 * a little longer or shorter than the last (12% in the main case), and deeper or shallower (25%).
 * The swing of the face size is 0.03 to 0.12 percent of the width of the face (for a face 220 points wide,
 * a tenth to a quarter of a point). The true rate is the number of breaths begun in the minute.
 */
const path = require('path');
const FS = 30, N = 1800, BIG = 8192;
function rng(seed) {
  let s = (seed * 2654435761) >>> 0 || 1;
  const u = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return (s + 0.5) / 4294967296; };
  const n = () => { let a = u(), b = u(); return Math.sqrt(-2 * Math.log(a)) * Math.cos(2 * Math.PI * b); };
  return { u, n };
}
const T = Array.from({ length: N }, (_, i) => i / FS);

module.exports = function makeBench(parts) {
  let SCALE = 1;
  // Random drift with no rhythm: power falling with frequency to the power `slope` between 0.005 and 0.9 Hz,
  // `pct` percent of swing (root mean square) expected over 0.08 to 0.5 Hz. shape(f): extra strength at some paces.
  // Made as 273 seconds in one piece, of which a minute is cut out at a random place.
  function drift(R, slope, pct, shape) {
    const re = new Float64Array(BIG), im = new Float64Array(BIG), df = FS / BIG; let inBand = 0;
    const power = f => Math.pow(f, -slope) * (shape ? shape(f) : 1);
    for (let k = 1; k < BIG / 2; k++) { const f = k * df; if (f >= 0.08 && f <= 0.5) inBand += 2 * power(f); }
    const sc = (pct / 100) / Math.sqrt(inBand);
    for (let k = 1; k < BIG / 2; k++) {
      const f = k * df; if (f < 0.005 || f > 0.9) continue;
      const a = Math.sqrt(power(f) / 2) * sc; re[k] = a * R.n(); im[k] = a * R.n(); re[BIG - k] = re[k]; im[BIG - k] = -im[k];
    }
    parts.fft(re, im, true);
    const off = Math.floor(R.u() * (BIG - N)), out = new Float64Array(N);
    for (let i = 0; i < N; i++) out[i] = re[off + i] * SCALE;
    return out;
  }
  // the size of what the engine's inverse transform returns, measured once
  (function () {
    const R = rng(12345); let s = 0, n = 0;
    for (let k = 0; k < 40; k++) { const d = drift(R, 0, 1, f => (f >= 0.08 && f <= 0.5 ? 1 : 0)); for (let i = 0; i < N; i++) { s += d[i] * d[i]; n++; } }
    SCALE = 0.01 / Math.sqrt(s / n);
  })();
  function slowNoise(R, f1, f2, k) {
    const comps = []; for (let i = 0; i < k; i++) comps.push([f1 + (f2 - f1) * R.u(), 2 * Math.PI * R.u(), 0.5 + R.u()]);
    let norm = 0; comps.forEach(c => { norm += c[2] * c[2] / 2; }); norm = Math.sqrt(norm);
    return T.map(tt => { let s = 0; for (const c of comps) s += c[2] * Math.sin(2 * Math.PI * c[0] * tt + c[1]); return s / norm; });
  }
  // the breathing wave, of unit swing, breath by breath; vary = how much one breath differs in length from the next
  function breathWave(R, rate0, vary) {
    const hz = rate0 / 60, trend = slowNoise(R, 0.005, 0.03, 4), b = new Float64Array(N), breaths = []; let tt = -R.u() / hz;
    while (tt < 62) {
      const usual = 1 / hz * (1 + 0.06 * trend[Math.min(N - 1, Math.max(0, Math.round(tt * FS)))]);
      const len = Math.max(0.5 * usual, usual * (1 + vary * R.n()));
      breaths.push([tt, len, Math.max(0.3, 1 + 0.25 * R.n())]); tt += len;
    }
    let count = 0; for (const br of breaths) if (br[0] >= 0 && br[0] < 60) count++;
    for (const br of breaths) {
      const i0 = Math.max(0, Math.ceil(br[0] * FS)), i1 = Math.min(N - 1, Math.floor((br[0] + br[1]) * FS));
      for (let i = i0; i <= i1; i++) { const ph = (T[i] - br[0]) / br[1]; b[i] = Math.SQRT2 * br[2] * (Math.sin(2 * Math.PI * ph) + 0.25 * Math.sin(4 * Math.PI * ph + 0.8)) / 1.03; }
    }
    return { b, count };
  }
  /*
   * make(seed, o) -> { d: what the engine's breathing step takes, truth: { rate, size } }
   *   o.breath   true = the person breathes; o.vary: 0.12 by default; o.rate: [slowest, fastest]
   *   o.drift    'steps' = one to three sudden shifts of posture as well; 'bump' = the drift of the face size
   *              is 2 to 6 times stronger around one pace (10 to 28 a minute, 3 to 6 a minute wide)
   */
  function make(seed, o) {
    o = o || {};
    const R = rng(seed * 31 + 17), U = (a, b) => a + (b - a) * R.u(), range = (v, d) => { const q = v || d; return U(q[0], q[1]); };
    const rate0 = range(o.rate, [12, 19.2]);
    let shape = null;
    if (o.drift === 'bump') { const c = U(10, 28) / 60, sg = U(3, 6) / 60, h = U(2, 6); shape = f => 1 + h * Math.exp(-0.5 * ((f - c) / sg) * ((f - c) / sg)); }
    const br = o.breath ? breathWave(R, rate0, o.vary != null ? o.vary : 0.12) : null;
    // size of the breathing in each sign: percent for the three slow signs, share of the gap for the heartbeats
    const sSize = br ? range(o.size, [0.03, 0.12]) : 0, sRise = br ? range(o.rise, [0, 0.06]) : 0, sLum = br ? range(o.lum, [0, 0.03]) : 0, sGap = br ? range(o.gap, [0, 0.02]) : 0;
    const dS = drift(R, 1.0, U(0.03, 0.06), shape), dY = drift(R, 2.0, U(0.10, 0.22)), dL = drift(R, 1.5, U(0.05, 0.3));
    if (o.drift === 'steps') {
      const ns = 1 + Math.floor(3 * R.u());
      for (let s = 0; s < ns; s++) {
        const at = U(5, 55), h = U(0.1, 0.5) / 100 * (R.u() < 0.5 ? -1 : 1), w = U(0.2, 1);
        for (let i = 0; i < N; i++) { const st = h / (1 + Math.exp(-(T[i] - at) / w)); dS[i] += st; dY[i] += 2 * st; dL[i] += 3 * st; }
      }
    }
    const gs = new Float64Array(N), gy = new Float64Array(N), lum = new Float64Array(N);
    for (let i = 0; i < N; i++) { const b = br ? br.b[i] : 0; gs[i] = 220 * (1 + dS[i] + sSize / 100 * b); gy[i] = 220 + 220 * (dY[i] + sRise / 100 * b); lum[i] = 120 * (1 + dL[i] + sLum / 100 * b); }
    const hr = U(55, 95), wander = slowNoise(R, 0.01, 0.08, 6), miss = U(0.01, 0.1), times = []; let t = R.u();
    while (t < 60) { const i = Math.min(N - 1, Math.round(t * FS)); times.push(t); t += 60 / hr * (1 + 0.02 * wander[i] + sGap * (br ? br.b[i] / Math.SQRT2 : 0)); }
    const timed = times.map(v => v + miss * R.n()).sort((a, b) => a - b);
    return { d: { lum, valid: new Uint8Array(N).fill(1), beats: { times: timed, clean: timed.map(() => 1) }, hrv: { clean_share: 1 }, gy, gs, fromCells: true },
      truth: { rate: br ? br.count : null, size: sSize } };
  }
  return { make };
};

if (require.main === module) {
  const args = process.argv.slice(2), opt = (nm, d) => { const i = args.indexOf(nm); return i < 0 ? d : args[i + 1]; };
  const E = require(path.resolve(args[0])), P = E._parts, bench = module.exports(P);
  const n0 = +opt('--n', '20000'), n1 = +opt('--nb', '6000'), seed0 = +opt('--seed', '600000');
  console.log('engine ' + E.version);
  console.log('No breathing in any sign: how many scans get a rate');
  for (const [label, o] of [['drift only', {}], ['drift with sudden shifts of posture', { drift: 'steps' }], ['drift of the face size stronger around one pace', { drift: 'bump' }]]) {
    let given = 0, how = {};
    for (let k = 0; k < n0; k++) { const b = P.breathingRate(bench.make(seed0 + k, o).d); if (b.ok) { given++; const w = b.how.indexOf(' alone') > 0 ? 'one sign alone' : 'two signs'; how[w] = (how[w] || 0) + 1; } }
    console.log('  ' + label.padEnd(48) + given + ' of ' + n0 + ' (' + (100 * given / n0).toFixed(2) + '%)' + (given ? '  ' + JSON.stringify(how) : ''));
  }
  console.log('Breathing: how many scans get a rate, and how far it is from the breaths counted');
  for (const [label, o] of [['breaths 3% apart in length (very even)', { vary: 0.03 }], ['breaths 12% apart in length (usual at rest)', {}], ['breaths 20% apart in length (uneven)', { vary: 0.2 }], ['slow breathing, 6 to 9.5 a minute (below the range)', { rate: [6, 9.5] }]]) {
    let given = 0, weak = 0, weakGiven = 0, errs = [];
    for (let k = 0; k < n1; k++) {
      const s = bench.make(seed0 + k, Object.assign({ breath: true }, o)), b = P.breathingRate(s.d), isWeak = s.truth.size < 0.0525;
      if (isWeak) weak++;
      if (b.ok) { given++; if (isWeak) weakGiven++; errs.push(Math.abs(b.rate - s.truth.rate)); }
    }
    errs.sort((a, b) => a - b);
    console.log('  ' + label.padEnd(52) + 'rate given ' + (100 * given / n1).toFixed(1) + '% (smallest quarter of swings: ' + (100 * weakGiven / Math.max(1, weak)).toFixed(1) + '%)' +
      (given ? ' | of the rates given: middle error ' + errs[errs.length >> 1].toFixed(1) + ', more than 2 off ' + (100 * errs.filter(e => e > 2).length / given).toFixed(1) + '%, more than 3 off ' + (100 * errs.filter(e => e > 3).length / given).toFixed(1) + '%' : ''));
  }
}
