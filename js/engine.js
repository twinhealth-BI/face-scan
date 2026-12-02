/*
 * Twin face scan - pulse engine
 *
 * Takes the colour of 36 small cells of facial skin for every camera frame (from track.js), with the real
 * time of every frame, and works out:
 *   heart rate, heart rate at the start and end of the scan, beat-to-beat intervals,
 *   heart rate variability (SDNN, RMSSD, pNN50), stress index, breathing rate
 *   and a quality grade that decides whether a reading is shown or withheld.
 * It also gives an oxygen level by a published formula; that one is an estimate, not a measurement
 * (see oxygenEstimate).
 * (It still takes the three skin boxes of page version 1 as well, so scans saved then can be replayed.)
 *
 * Works in the browser (window.TwinPulse) and in Node (require), so the same code is tested
 * against scans with known answers.
 *
 * Rules the engine follows:
 *   1. Never assume a frame rate. Every frame carries its own capture time; the signal is put on
 *      an even 30-samples-a-second grid from those times before anything else is done.
 *   2. Cells count by how steady they are. Cells that are not skin, or sit on an edge, count little or
 *      nothing; the rest are dealt into three separate sets of skin (composeAreas).
 *   3. Three readings of the pulse on each set: POS and CHROM (published colour-difference methods) and
 *      the least-noise mix (mixPulse). A heart rate is reported only when at least two of the three
 *      readings and at least two of the three sets of skin agree, and it stands clear of the next-best
 *      candidate (see "When is a reading shown?" in analyze).
 *   4. The heart rate is followed through the scan second by second, in 20-second windows, so a rate
 *      that is settling after activity is still read. (A second reading with 30-second windows was tried
 *      on 2026-12-02: it gave more readings for weak pulses, but also let wrong ones through when there
 *      was no pulse, 1 in 2,300 made-up scans and 9 in 500 with strong movement, so it is not used.)
 *   5. Parts of the scan with movement, a camera pause or a brightness jump are left out rather
 *      than failing the whole scan.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TwinPulse = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = 'twin-pulse-2.1';
  var FS = 30;                     // samples a second after resampling
  var HR_MIN = 42, HR_MAX = 190;   // heart rates searched, beats a minute
  // 20 s: twice as long as in version 1. A weak pulse stands twice as far above the noise in a window
  // twice as long, and a resting heart rate changes little within 20 s.
  var WIN_DEFAULT = 20;            // seconds
  var WIN_S = WIN_DEFAULT, HOP_S = 1;       // sliding window used to follow the heart rate
  var NFFT = 4096;
  var STEP = FS / NFFT * 60;       // width of one frequency bin in beats a minute (0.44)
  var BIN_LO = Math.floor(HR_MIN / STEP), BIN_HI = Math.ceil(HR_MAX / STEP), NB = BIN_HI - BIN_LO + 1;
  function bpmOfBin(b) { return (b + BIN_LO) * STEP; }

  // weak preference for ordinary heart rates (centre 75, wide): only decides between near-equal candidates
  var LOG_PRIOR = new Float64Array(NB);
  (function () { for (var b = 0; b < NB; b++) { var z = (Math.log(bpmOfBin(b)) - Math.log(75)) / 0.40; LOG_PRIOR[b] = -0.5 * z * z; } })();

  // ------------------------------------------------------------------ small maths
  function mean(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i]; return a.length ? s / a.length : 0; }
  function std(a) {
    if (a.length < 2) return 0;
    var m = mean(a), s = 0;
    for (var i = 0; i < a.length; i++) { var d = a[i] - m; s += d * d; }
    return Math.sqrt(s / (a.length - 1));
  }
  function median(a) {
    if (!a.length) return NaN;
    var b = Array.prototype.slice.call(a).sort(function (x, y) { return x - y; });
    var h = b.length >> 1;
    return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2;
  }
  function clamp(x, lo, hi) { return x < lo ? lo : (x > hi ? hi : x); }
  function nextPow2(n) { var p = 1; while (p < n) p <<= 1; return p; }
  function round1(v) { return Math.round(v * 10) / 10; }

  // in-place FFT, length must be a power of two
  function fft(re, im, inverse) {
    var n = re.length, i, j, k, len;
    for (i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { var tr = re[i]; re[i] = re[j]; re[j] = tr; var ti = im[i]; im[i] = im[j]; im[j] = ti; }
    }
    for (len = 2; len <= n; len <<= 1) {
      var ang = 2 * Math.PI / len * (inverse ? 1 : -1);
      var wr = Math.cos(ang), wi = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        var cr = 1, ci = 0, half = len >> 1;
        for (k = 0; k < half; k++) {
          var a = i + k, b = a + half;
          var xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
          var ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
    if (inverse) for (i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }

  var _hann = {};
  function hann(n) {
    if (_hann[n]) return _hann[n];
    var w = new Float64Array(n);
    for (var i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
    _hann[n] = w;
    return w;
  }

  // Zero-phase band-pass done in the frequency domain with soft edges (no ringing, no delay).
  // f1..f2 is the pass band in Hz, edge is the width of each soft edge in Hz.
  function bandpass(x, fs, f1, f2, edge) {
    var n = x.length, pad = Math.min(n - 1, Math.round(3 * fs));
    var m = nextPow2(n + 2 * pad);
    var re = new Float64Array(m), im = new Float64Array(m), i;
    var mu = mean(x);
    for (i = 0; i < pad; i++) re[i] = 2 * x[0] - x[pad - i] - mu;                     // mirrored start
    for (i = 0; i < n; i++) re[pad + i] = x[i] - mu;
    for (i = 0; i < pad; i++) re[pad + n + i] = 2 * x[n - 1] - x[n - 2 - i] - mu;     // mirrored end
    fft(re, im, false);
    edge = edge || 0.1;
    for (i = 0; i <= m / 2; i++) {
      var f = i * fs / m, g;
      if (f <= f1 - edge || f >= f2 + edge) g = 0;
      else if (f < f1) g = 0.5 - 0.5 * Math.cos(Math.PI * (f - (f1 - edge)) / edge);
      else if (f > f2) g = 0.5 + 0.5 * Math.cos(Math.PI * (f - f2) / edge);
      else g = 1;
      re[i] *= g; im[i] *= g;
      if (i > 0 && i < m / 2) { re[m - i] *= g; im[m - i] *= g; }
    }
    fft(re, im, true);
    var out = new Float64Array(n);
    for (i = 0; i < n; i++) out[i] = re[pad + i];
    return out;
  }

  // linear interpolation of (t, x) onto an even grid
  function resample(t, x, grid) {
    var out = new Float64Array(grid.length), j = 0, n = t.length;
    for (var i = 0; i < grid.length; i++) {
      var g = grid[i];
      while (j < n - 2 && t[j + 1] < g) j++;
      var t0 = t[j], t1 = t[j + 1];
      var a = t1 > t0 ? (g - t0) / (t1 - t0) : 0;
      a = clamp(a, 0, 1);
      out[i] = x[j] + a * (x[j + 1] - x[j]);
    }
    return out;
  }

  function runningMean(x, L) {
    var n = x.length, out = new Float64Array(n), half = L >> 1, sum = 0, cnt = 0, lo = 0, hi = -1;
    for (var i = 0; i < n; i++) {
      var a = Math.max(0, i - half), b = Math.min(n - 1, i + half);
      while (hi < b) { hi++; sum += x[hi]; cnt++; }
      while (lo < a) { sum -= x[lo]; lo++; cnt--; }
      out[i] = sum / cnt;
    }
    return out;
  }

  // ------------------------------------------------------------------ pulse from colour (heartbeats point up in all three)
  // POS method (Wang et al. 2017)
  function posPulse(R, G, B) {
    var n = R.length, L = Math.round(1.6 * FS), out = new Float64Array(n);
    var s1 = new Float64Array(L), s2 = new Float64Array(L);
    for (var s = 0; s + L <= n; s++) {
      var mr = 0, mg = 0, mb = 0, i;
      for (i = 0; i < L; i++) { mr += R[s + i]; mg += G[s + i]; mb += B[s + i]; }
      mr /= L; mg /= L; mb /= L;
      if (mr <= 0 || mg <= 0 || mb <= 0) continue;
      var m1 = 0, m2 = 0;
      for (i = 0; i < L; i++) {
        var r = R[s + i] / mr, g = G[s + i] / mg, b = B[s + i] / mb;
        s1[i] = g - b; s2[i] = g + b - 2 * r;
        m1 += s1[i]; m2 += s2[i];
      }
      m1 /= L; m2 /= L;
      var v1 = 0, v2 = 0;
      for (i = 0; i < L; i++) { v1 += (s1[i] - m1) * (s1[i] - m1); v2 += (s2[i] - m2) * (s2[i] - m2); }
      var alpha = Math.sqrt(v1 / (v2 + 1e-18));
      var hm = m1 + alpha * m2;
      for (i = 0; i < L; i++) out[s + i] -= (s1[i] + alpha * s2[i] - hm);
    }
    return bandpass(out, FS, 0.65, 3.6, 0.15);
  }

  // CHROM method (de Haan and Jeanne 2013)
  function chromPulse(R, G, B) {
    var n = R.length, L = Math.round(1.6 * FS), i, half = L >> 1;
    var X = new Float64Array(n), Y = new Float64Array(n);
    var cr = runningMean(R, L), cg = runningMean(G, L), cb = runningMean(B, L);   // slow drift of light and exposure
    for (i = 0; i < n; i++) {
      var r = R[i] / (cr[i] || 1), g = G[i] / (cg[i] || 1), b = B[i] / (cb[i] || 1);
      X[i] = 3 * r - 2 * g;
      Y[i] = 1.5 * r + g - 1.5 * b;
    }
    var Xf = bandpass(X, FS, 0.65, 3.6, 0.15), Yf = bandpass(Y, FS, 0.65, 3.6, 0.15);
    var out = new Float64Array(n), w = hann(L);
    for (var s = 0; s + L <= n; s += half) {
      var vx = 0, vy = 0, mx = 0, my = 0;
      for (i = 0; i < L; i++) { mx += Xf[s + i]; my += Yf[s + i]; }
      mx /= L; my /= L;
      for (i = 0; i < L; i++) { vx += (Xf[s + i] - mx) * (Xf[s + i] - mx); vy += (Yf[s + i] - my) * (Yf[s + i] - my); }
      var alpha = Math.sqrt(vx / (vy + 1e-18));
      for (i = 0; i < L; i++) out[s + i] += w[i] * (Xf[s + i] - alpha * Yf[s + i]);
    }
    return out;
  }

  // Green channel: skin gets darker in green at every beat
  function greenPulse(R, G, B) {
    var n = G.length, L = Math.round(1.6 * FS), cg = runningMean(G, L), x = new Float64Array(n);
    for (var i = 0; i < n; i++) x[i] = -(G[i] / (cg[i] || 1) - 1);
    return bandpass(x, FS, 0.65, 3.6, 0.15);
  }

  /*
   * Least-noise mix. A heartbeat changes red, green and blue in known proportions (about 0.33 : 0.77 : 0.53).
   * Of all the ways of mixing the three colours that pass a change of exactly those proportions at full
   * size, this takes the one that lets the least of everything else through, worked out from how the three
   * colours of this scan move together in the heart-rate band. Where the brightness of the skin is steady
   * it uses brightness too (the largest part of a heartbeat's colour change); where brightness is noisy
   * it leaves it out by itself. ref (optional) is the brightness of the background: the part of each
   * colour that moves with it (camera exposure, room light) is taken out first.
   */
  var PULSE_MIX = [0.33, 0.77, 0.53];
  function mixPulse(R, G, B, ref, valid) {
    var n = R.length, L = Math.round(1.6 * FS), i, a, b;
    var src = [R, G, B], X = [];
    for (a = 0; a < 3; a++) {
      var slow = runningMean(src[a], L), x = new Float64Array(n);
      for (i = 0; i < n; i++) x[i] = src[a][i] / (slow[i] || 1) - 1;
      X.push(bandpass(x, FS, 0.65, 3.6, 0.15));
    }
    if (ref) {
      var rr = 0;
      for (i = 0; i < n; i++) if (!valid || valid[i]) rr += ref[i] * ref[i];
      if (rr > 0) for (a = 0; a < 3; a++) {
        var xr = 0;
        for (i = 0; i < n; i++) if (!valid || valid[i]) xr += X[a][i] * ref[i];
        var beta = xr / rr;
        for (i = 0; i < n; i++) X[a][i] -= beta * ref[i];
      }
    }
    // how the three colours move together
    var C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], cnt = 0;
    for (i = 0; i < n; i++) if (!valid || valid[i]) { cnt++; for (a = 0; a < 3; a++) for (b = a; b < 3; b++) C[a][b] += X[a][i] * X[b][i]; }
    if (cnt < 100) return new Float64Array(n);
    var tr = 0;
    for (a = 0; a < 3; a++) for (b = a; b < 3; b++) { C[a][b] /= cnt; C[b][a] = C[a][b]; }
    for (a = 0; a < 3; a++) tr += C[a][a];
    for (a = 0; a < 3; a++) C[a][a] += 0.02 * tr / 3;                 // a little caution, so no colour is trusted blindly
    // w = C^-1 p / (p' C^-1 p): solve C w = p
    var det = C[0][0] * (C[1][1] * C[2][2] - C[1][2] * C[2][1]) - C[0][1] * (C[1][0] * C[2][2] - C[1][2] * C[2][0]) + C[0][2] * (C[1][0] * C[2][1] - C[1][1] * C[2][0]);
    if (!(Math.abs(det) > 1e-40)) return new Float64Array(n);
    var p = PULSE_MIX, inv = [
      [(C[1][1] * C[2][2] - C[1][2] * C[2][1]) / det, (C[0][2] * C[2][1] - C[0][1] * C[2][2]) / det, (C[0][1] * C[1][2] - C[0][2] * C[1][1]) / det],
      [(C[1][2] * C[2][0] - C[1][0] * C[2][2]) / det, (C[0][0] * C[2][2] - C[0][2] * C[2][0]) / det, (C[0][2] * C[1][0] - C[0][0] * C[1][2]) / det],
      [(C[1][0] * C[2][1] - C[1][1] * C[2][0]) / det, (C[0][1] * C[2][0] - C[0][0] * C[2][1]) / det, (C[0][0] * C[1][1] - C[0][1] * C[1][0]) / det]];
    var w = [0, 0, 0], g = 0;
    for (a = 0; a < 3; a++) { for (b = 0; b < 3; b++) w[a] += inv[a][b] * p[b]; g += w[a] * p[a]; }
    var out = new Float64Array(n);
    for (i = 0; i < n; i++) out[i] = -(w[0] * X[0][i] + w[1] * X[1][i] + w[2] * X[2][i]) / g;      // a heartbeat darkens the skin, and points up here
    return out;
  }

  // ------------------------------------------------------------------ spectra over time
  // Power of x in each sliding window (WIN_S seconds), for the heart-rate bins only -> [slice][bin]
  function slidingSpectra(x, sliceOk) {
    var L = Math.round(WIN_S * FS), hop = Math.round(HOP_S * FS), w = hann(L), out = [];
    var re = new Float64Array(NFFT), im = new Float64Array(NFFT);
    for (var s = 0, ti = 0; s + L <= x.length; s += hop, ti++) {
      var p = new Float64Array(NB), i, m = 0;
      if (sliceOk[ti]) {
        for (i = 0; i < L; i++) m += x[s + i];
        m /= L;
        re.fill(0); im.fill(0);
        for (i = 0; i < L; i++) re[i] = (x[s + i] - m) * w[i];
        fft(re, im, false);
        for (i = 0; i < NB; i++) p[i] = re[i + BIN_LO] * re[i + BIN_LO] + im[i + BIN_LO] * im[i + BIN_LO];
      }
      out.push(p);
    }
    return out;
  }

  // Divide every slice by the noise floor: the time-average spectrum, smoothed with a running
  // median 15 bpm either side (a narrow pulse peak does not lift its own floor).
  function whiten(P, sliceOk) {
    var T = P.length, avg = new Float64Array(NB), used = 0, t, b;
    for (t = 0; t < T; t++) if (sliceOk[t]) { used++; for (b = 0; b < NB; b++) avg[b] += P[t][b]; }
    if (!used) return null;
    for (b = 0; b < NB; b++) avg[b] /= used;
    var half = Math.round(15 / STEP), floor = new Float64Array(NB), buf = [];
    for (b = 0; b < NB; b += 3) {
      buf.length = 0;
      for (var z = Math.max(0, b - half); z <= Math.min(NB - 1, b + half); z += 2) buf.push(avg[z]);
      var md = median(buf);
      for (var z2 = b; z2 < Math.min(NB, b + 3); z2++) floor[z2] = md;
    }
    var W = [], best = 0;
    for (t = 0; t < T; t++) {
      var w = new Float64Array(NB);
      if (sliceOk[t]) for (b = 0; b < NB; b++) w[b] = P[t][b] / (floor[b] + 1e-30);
      W.push(w);
    }
    for (b = 0; b < NB; b++) { var v = avg[b] / (floor[b] + 1e-30); if (v > best) best = v; }
    return { W: W, peak: best };       // peak = how far the strongest rhythm stands above the floor
  }

  // Smooth path of most evidence through the slices (dynamic programming).
  // R[slice][bin] = evidence; a change of rate between slices is allowed up to 5 bpm and costs more the larger it is.
  function followPath(R) {
    var T = R.length, J = Math.ceil(5 / STEP), sig = 2 / STEP, t, b, j;
    var pen = new Float64Array(2 * J + 1);
    for (j = -J; j <= J; j++) pen[j + J] = 0.5 * (j / sig) * (j / sig);
    var score = new Float64Array(NB), back = [];
    for (b = 0; b < NB; b++) score[b] = R[0][b];
    for (t = 1; t < T; t++) {
      var ns = new Float64Array(NB), bk = new Int32Array(NB);
      for (b = 0; b < NB; b++) {
        var best = -Infinity, bi = b;
        for (j = Math.max(0, b - J); j <= Math.min(NB - 1, b + J); j++) {
          var v = score[j] - pen[j - b + J];
          if (v > best) { best = v; bi = j; }
        }
        ns[b] = best + R[t][b]; bk[b] = bi;
      }
      back.push(bk); score = ns;
    }
    var path = new Int32Array(T), end = 0;
    for (b = 1; b < NB; b++) if (score[b] > score[end]) end = b;
    path[T - 1] = end;
    for (t = T - 1; t > 0; t--) path[t - 1] = back[t - 1][path[t]];
    return path;
  }
  // exact rate in each slice: position of the peak between bins
  function pathRates(R, path) {
    var out = new Float64Array(path.length);
    for (var t = 0; t < path.length; t++) {
      var b = path[t], off = 0;
      if (b > 0 && b < NB - 1) {
        var y0 = R[t][b - 1], y1 = R[t][b], y2 = R[t][b + 1], den = y0 - 2 * y1 + y2;
        off = den < 0 ? clamp(0.5 * (y0 - y2) / den, -0.5, 0.5) : 0;
      }
      out[t] = bpmOfBin(b + off);
    }
    return out;
  }

  // ------------------------------------------------------------------ cells into skin areas
  /*
   * scan.cells = { count, data: [frame][cell][r, g, b] as one flat list, ok: [frame][cell] 1 or 0 (cell fully in the picture) }
   *
   * Which cells count, and how much:
   *   1. A cell must have been inside the picture for at least 98 in 100 frames.
   *   2. It must look like the person's skin: its colour mix within a set distance of the typical cell of the
   *      cheek rows, and its brightness between 0.35 and 2.2 times that cell's (leaves out hair, eyebrows,
   *      glasses, background, clothes).
   *   3. How much it counts = 1 / colour noise squared. Colour noise = how much the cell's
   *      colour-difference signal swings in the heart-rate band, as a share of its level. A cell on an edge
   *      or a moving mouth is noisy and counts little; a calm stretch of cheek counts a lot. No cell counts
   *      more than 3 times the typical cell, and cells under a tenth of the typical cell are left out.
   * The cells kept are dealt into three sets of equal total weight, heaviest first, so each set is a
   * separate reading of the same pulse with similar noise. The colour of a set is the weighted average of its cells.
   */
  function composeAreas(scan, t, grid, valid) {
    var C = scan.cells, nc = C.count, n = t.length, N = grid.length, data = C.data, okc = C.ok, c, i, ch;
    var cells = [], L16 = Math.round(1.6 * FS);
    for (c = 0; c < nc; c++) {
      var seen = 0;
      for (i = 0; i < n; i++) seen += okc ? okc[i * nc + c] : 1;
      if (seen < 0.98 * n) { cells.push({ kept: false, why: 'outside' }); continue; }
      var col = [new Float64Array(n), new Float64Array(n), new Float64Array(n)], last = [0, 0, 0], started = false;
      for (i = 0; i < n; i++) {
        var have = !okc || okc[i * nc + c];
        for (ch = 0; ch < 3; ch++) { if (have) last[ch] = data[(i * nc + c) * 3 + ch]; col[ch][i] = last[ch]; }
        if (have && !started) { started = true; for (var z = 0; z < i; z++) for (ch = 0; ch < 3; ch++) col[ch][z] = last[ch]; }
      }
      var R = resample(t, col[0], grid), G = resample(t, col[1], grid), B = resample(t, col[2], grid);
      var mr = mean(R), mg = mean(G), mb = mean(B), sum = mr + mg + mb || 1;
      cells.push({ kept: true, R: R, G: G, B: B, luma: 0.299 * mr + 0.587 * mg + 0.114 * mb, r: mr / sum, g: mg / sum });
    }
    // the person's skin colour: the typical cell of the cheek rows (rows 3 and 4 of 6), or of all cells if those are missing
    var cols = Math.round(nc / 6), ref = [];
    for (c = 2 * cols; c < 4 * cols && c < nc; c++) if (cells[c].kept) ref.push(cells[c]);
    if (ref.length < 3) ref = cells.filter(function (q) { return q.kept; });
    var report = { cells: nc, used: 0, left_out: { outside: 0, not_skin: 0, noisy: 0 } };
    if (!ref.length) { report.left_out.outside = nc; return { names: [], areas: {}, report: report }; }
    var r0 = median(ref.map(function (q) { return q.r; })), g0 = median(ref.map(function (q) { return q.g; })), l0 = median(ref.map(function (q) { return q.luma; }));
    var list = [];
    for (c = 0; c < nc; c++) {
      var q = cells[c];
      if (!q.kept) { report.left_out.outside++; continue; }
      var skin = q.luma > 30 && q.luma < 240 && q.luma > 0.35 * l0 && q.luma < 2.2 * l0 && Math.abs(q.r - r0) < 0.06 && Math.abs(q.g - g0) < 0.035;
      if (!skin) { q.kept = false; q.why = 'not_skin'; report.left_out.not_skin++; continue; }
      var cr = runningMean(q.R, L16), cg = runningMean(q.G, L16), cb = runningMean(q.B, L16);
      var x1 = new Float64Array(N), x2 = new Float64Array(N);
      for (i = 0; i < N; i++) { var rr = q.R[i] / (cr[i] || 1), gg = q.G[i] / (cg[i] || 1), bb = q.B[i] / (cb[i] || 1); x1[i] = gg - bb; x2[i] = gg + bb - 2 * rr; }
      var f1 = bandpass(x1, FS, 0.65, 3.6, 0.15), f2 = bandpass(x2, FS, 0.65, 3.6, 0.15);
      var v1 = 0, v2 = 0, cnt = 0;
      for (i = 0; i < N; i++) if (valid[i]) { v1 += f1[i] * f1[i]; v2 += f2[i] * f2[i]; cnt++; }
      var alpha = Math.sqrt(v1 / (v2 + 1e-30)), vs = 0;
      for (i = 0; i < N; i++) if (valid[i]) { var sv = f1[i] + alpha * f2[i]; vs += sv * sv; }
      q.noise = Math.sqrt(vs / Math.max(cnt, 1));               // swing of the colour-difference signal, as a share of the level
      q.index = c; list.push(q);
    }
    if (!list.length) return { names: [], areas: {}, report: report };
    // q.e = how much the cell counts in the pulse signal (1 / colour noise squared), capped and floored;
    // q.w = the weight its raw colour gets so that it counts that much (a dark cell needs a larger one)
    list.forEach(function (q) { q.e = 1 / (Math.max(q.noise, 1e-6) * Math.max(q.noise, 1e-6)); });
    var eTyp = median(list.map(function (q) { return q.e; }));
    list = list.filter(function (q) { if (q.e < 0.1 * eTyp) { q.kept = false; q.why = 'noisy'; report.left_out.noisy++; return false; } return true; });
    list.forEach(function (q) { if (q.e > 3 * eTyp) q.e = 3 * eTyp; q.w = q.e / q.luma; });
    list.sort(function (a, b) { return b.e - a.e; });
    var k = Math.min(3, list.length), sets = [], names = [], areas = {};
    for (i = 0; i < k; i++) sets.push({ w: 0, e: 0, cells: [], R: new Float64Array(N), G: new Float64Array(N), B: new Float64Array(N) });
    list.forEach(function (q) {
      var s = sets[0];
      for (var j = 1; j < k; j++) if (sets[j].e < s.e) s = sets[j];
      s.w += q.w; s.e += q.e; s.cells.push(q.index);
      for (var u = 0; u < N; u++) { s.R[u] += q.w * q.R[u]; s.G[u] += q.w * q.G[u]; s.B[u] += q.w * q.B[u]; }
    });
    sets.forEach(function (s, j) {
      for (var u = 0; u < N; u++) { s.R[u] /= s.w; s.G[u] /= s.w; s.B[u] /= s.w; }
      names.push('s' + (j + 1)); areas['s' + (j + 1)] = { R: s.R, G: s.G, B: s.B };
    });
    report.used = list.length;
    report.sets = sets.map(function (s) { return s.cells; });
    // per cell, for the record: brightness, colour noise in hundredths of a percent, share of the total weight in percent (0 = left out)
    var eAll = 0; list.forEach(function (q) { eAll += q.e; });
    report.brightness = cells.map(function (q) { return q.luma != null ? Math.round(q.luma) : 0; });
    report.noise = cells.map(function (q) { return q.noise != null ? Math.round(q.noise * 1e4 * 10) / 10 : 0; });
    report.weight = cells.map(function (q) { return q.kept && q.e ? Math.round(1000 * q.e / eAll) / 10 : 0; });
    report.raw_weight = cells.map(function (q) { return q.kept && q.w ? q.w : 0; });      // weight given to each cell's raw colour
    return { names: names, areas: areas, report: report };
  }

  /*
   * The colour of the three skin sets for every camera frame, from the cells and the weights the analysis chose
   * (report = result.cells). This is what is saved with a scan, so the analysis can be repeated later from the saved signal.
   */
  function setsFromCells(scan, report) {
    var out = {};
    if (!scan || !scan.cells || !report || !report.sets) return out;
    var nc = scan.cells.count, data = scan.cells.data, okc = scan.cells.ok, n = scan.t.length, w = report.raw_weight;
    report.sets.forEach(function (cellsOfSet, j) {
      var series = new Array(n), tot = 0, last = cellsOfSet.map(function () { return [0, 0, 0]; }), i, u;
      cellsOfSet.forEach(function (c) { tot += w[c]; });
      // the value of a cell that is briefly outside the picture is held, as in the analysis
      for (u = 0; u < cellsOfSet.length; u++) for (i = 0; i < n; i++) { var c0 = cellsOfSet[u]; if (!okc || okc[i * nc + c0]) { last[u] = [data[(i * nc + c0) * 3], data[(i * nc + c0) * 3 + 1], data[(i * nc + c0) * 3 + 2]]; break; } }
      for (i = 0; i < n; i++) {
        var r = 0, g = 0, b = 0;
        for (u = 0; u < cellsOfSet.length; u++) {
          var c = cellsOfSet[u], o = (i * nc + c) * 3;
          if (!okc || okc[i * nc + c]) last[u] = [data[o], data[o + 1], data[o + 2]];
          r += w[c] * last[u][0]; g += w[c] * last[u][1]; b += w[c] * last[u][2];
        }
        series[i] = [r / tot, g / tot, b / tot];
      }
      out['s' + (j + 1)] = series;
    });
    return out;
  }

  // ------------------------------------------------------------------ main analysis
  /*
   * scan = {
   *   t:    [ms]                 capture time of every frame (from the camera, not assumed)
   *   rois: { fh: [[r,g,b]..], cl: [...], cr: [...] }   average colour of each skin area per frame
   *   bg:   [[r,g,b]..]          average colour of the background (optional, recorded as a light check)
   *   pos:  [[x, y, size]..]     face position and size per frame (optional, used to spot movement)
   *   ok:   [1 | 0 ..]           1 when the face was found in that frame (optional)
   * }
   */
  function analyze(scan, opts) {
    opts = opts || {};
    WIN_S = opts.window_s || WIN_DEFAULT;
    var t = scan.t, n = t ? t.length : 0;
    var res = { version: VERSION, ok: false, reason: '', grade: 'Low' };
    if (!n || n < 150) { res.reason = 'too_few_frames'; return res; }

    // ---- frame timing facts (reported, never assumed)
    var durMs = t[n - 1] - t[0], gaps = [], i, k;
    for (i = 1; i < n; i++) gaps.push(t[i] - t[i - 1]);
    var medGap = median(gaps);
    res.timing = {
      frames: n,
      duration_s: durMs / 1000,
      measured_fps: (n - 1) / (durMs / 1000),
      typical_frame_gap_ms: medGap,
      longest_frame_gap_ms: Math.max.apply(null, gaps),
      frames_late: gaps.filter(function (g) { return g > 1.6 * medGap; }).length
    };
    if (durMs < 18000) { res.reason = 'too_short'; return res; }

    // ---- even 30-a-second grid from the real frame times
    var N = Math.floor(durMs / 1000 * FS) + 1, grid = new Float64Array(N);
    for (i = 0; i < N; i++) grid[i] = t[0] + i * 1000 / FS;

    // samples that fall in a camera pause (no frame for a quarter of a second or more) are not used
    var valid = new Uint8Array(N).fill(1);
    for (i = 1; i < n; i++) {
      if (t[i] - t[i - 1] >= 250) {
        var a0 = Math.floor((t[i - 1] - t[0]) / 1000 * FS), a1 = Math.ceil((t[i] - t[0]) / 1000 * FS);
        for (k = Math.max(0, a0); k <= Math.min(N - 1, a1); k++) valid[k] = 0;
      }
    }

    // ---- movement: fast change of face position or size
    var gy = null, gs = null;
    res.movement_share = 0;
    if (scan.pos && scan.pos.length === n) {
      var px = new Float64Array(n), py = new Float64Array(n), ps = new Float64Array(n);
      for (i = 0; i < n; i++) { px[i] = scan.pos[i][0]; py[i] = scan.pos[i][1]; ps[i] = scan.pos[i][2] || 1; }
      var gx = resample(t, px, grid);
      gy = resample(t, py, grid); gs = resample(t, ps, grid);
      var Wm = Math.round(0.2 * FS), moved = 0, pad = Math.round(0.3 * FS);
      for (i = Wm; i < N; i++) {
        var dx = gx[i] - gx[i - Wm], dy = gy[i] - gy[i - Wm], dsz = gs[i] - gs[i - Wm];
        var speed = Math.sqrt(dx * dx + dy * dy + dsz * dsz) / (gs[i] || 1) / 0.2;      // face-widths a second
        if (speed > (opts.moveLimit || 0.35)) {
          moved++;
          for (k = Math.max(0, i - pad); k <= Math.min(N - 1, i + pad); k++) valid[k] = 0;
        }
      }
      res.movement_share = moved / N;
    }

    // ---- frames in which the face was not found are not used
    res.face_lost_share = 0;
    if (scan.ok && scan.ok.length === n) {
      var okv = new Float64Array(n), lost = 0;
      for (i = 0; i < n; i++) okv[i] = scan.ok[i] ? 1 : 0;
      var gok = resample(t, okv, grid);
      for (i = 0; i < N; i++) if (gok[i] < 0.99) { valid[i] = 0; lost++; }
      res.face_lost_share = lost / N;
    }

    // ---- colour of each skin area on the grid
    // New capture: 36 small cells that stay on the same skin. The steady ones are put together into three
    // sets of skin (composeAreas). Old capture: three boxes, used as they are.
    var names, areas = {};
    if (scan.cells && scan.cells.data) {
      var made = composeAreas(scan, t, grid, valid);
      res.cells = made.report;
      if (!made.names.length) { res.reason = 'no_skin_signal'; return res; }
      names = made.names; areas = made.areas;
    } else {
      names = Object.keys(scan.rois || {}).filter(function (nm) { return scan.rois[nm] && scan.rois[nm].length === n; });
      if (!names.length) { res.reason = 'no_skin_signal'; return res; }
      names.forEach(function (nm) {
        var src = scan.rois[nm], r = new Float64Array(n), g = new Float64Array(n), b = new Float64Array(n);
        for (var q = 0; q < n; q++) { r[q] = src[q][0]; g[q] = src[q][1]; b[q] = src[q][2]; }
        areas[nm] = { R: resample(t, r, grid), G: resample(t, g, grid), B: resample(t, b, grid) };
      });
    }

    // an area is used only if it looks like lit skin (not too dark, not burnt out, red above blue)
    var usable = [];
    res.areas = {};
    names.forEach(function (nm) {
      var A = areas[nm], mr = mean(A.R), mg = mean(A.G), mb = mean(A.B);
      var luma = 0.299 * mr + 0.587 * mg + 0.114 * mb;
      var okArea = luma > 28 && luma < 242 && mr > mb * 0.95;
      res.areas[nm] = { brightness: Math.round(luma), used: okArea };
      if (okArea) usable.push(nm);
    });
    if (!usable.length) { res.reason = 'too_dark_or_too_bright'; return res; }

    // all usable areas together (more pixels, less noise)
    var all = { R: new Float64Array(N), G: new Float64Array(N), B: new Float64Array(N) };
    usable.forEach(function (nm) {
      for (var q = 0; q < N; q++) { all.R[q] += areas[nm].R[q]; all.G[q] += areas[nm].G[q]; all.B[q] += areas[nm].B[q]; }
    });
    for (i = 0; i < N; i++) { all.R[i] /= usable.length; all.G[i] /= usable.length; all.B[i] /= usable.length; }
    res.face_brightness = Math.round(0.299 * mean(all.R) + 0.587 * mean(all.G) + 0.114 * mean(all.B));

    // ---- brightness jumps (exposure or light change): leave a little under half a second around each out
    var lum = new Float64Array(N);
    for (i = 0; i < N; i++) lum[i] = 0.299 * all.R[i] + 0.587 * all.G[i] + 0.114 * all.B[i];
    var jumps = 0, padJ = Math.round(0.4 * FS);
    for (i = 3; i < N; i++) {
      if (Math.abs(lum[i] - lum[i - 3]) / (lum[i - 3] || 1) > 0.06) {
        jumps++;
        for (k = Math.max(0, i - padJ); k <= Math.min(N - 1, i + padJ); k++) valid[k] = 0;
      }
    }
    res.brightness_jump_share = jumps / N;

    var validShare = 0;
    for (i = 0; i < N; i++) validShare += valid[i];
    validShare /= N;
    res.usable_share = validShare;
    if (validShare < 0.45) { res.reason = res.movement_share > 0.2 ? 'too_much_movement' : 'interrupted'; return res; }

    // background rhythm compared with the face (recorded only; high values point to flickering light or a moving camera)
    if (scan.bg && scan.bg.length === n) {
      var bl = new Float64Array(n);
      for (i = 0; i < n; i++) bl[i] = 0.299 * scan.bg[i][0] + 0.587 * scan.bg[i][1] + 0.114 * scan.bg[i][2];
      var bgG = resample(t, bl, grid), bgm = runningMean(bgG, Math.round(1.6 * FS)), lm0 = runningMean(lum, Math.round(1.6 * FS));
      var lumN = new Float64Array(N);
      for (i = 0; i < N; i++) { bgG[i] = bgG[i] / (bgm[i] || 1) - 1; lumN[i] = lum[i] / (lm0[i] || 1) - 1; }
      res.background_rhythm = std(bandpass(bgG, FS, 0.65, 3.6, 0.15)) / (std(bandpass(lumN, FS, 0.65, 3.6, 0.15)) + 1e-12);
    }

    // ---- sliding windows; a window is used when at least 70% of it is usable
    var L = Math.round(WIN_S * FS), hop = Math.round(HOP_S * FS), T = Math.floor((N - L) / hop) + 1;
    if (T < 8) { res.reason = 'too_short'; return res; }
    var sliceOk = new Uint8Array(T), okCount = 0;
    for (var ti = 0; ti < T; ti++) {
      var good = 0;
      for (i = 0; i < L; i++) good += valid[ti * hop + i];
      sliceOk[ti] = good / L >= 0.7 ? 1 : 0;
      okCount += sliceOk[ti];
    }
    if (okCount < 8) { res.reason = res.movement_share > 0.2 ? 'too_much_movement' : 'interrupted'; return res; }

    // ---- candidate pulse signals: 3 readings x (each area + all areas together)
    // brightness of the background in the heart-rate band, for the least-noise mix
    var bgRef = null;
    if (scan.bg && scan.bg.length === n) {
      var bl2 = new Float64Array(n);
      for (i = 0; i < n; i++) bl2[i] = 0.299 * scan.bg[i][0] + 0.587 * scan.bg[i][1] + 0.114 * scan.bg[i][2];
      var bg2 = resample(t, bl2, grid), bgSlow = runningMean(bg2, Math.round(1.6 * FS));
      if (mean(bg2) > 20) { for (i = 0; i < N; i++) bg2[i] = bg2[i] / (bgSlow[i] || 1) - 1; bgRef = bandpass(bg2, FS, 0.65, 3.6, 0.15); }
    }
    var ALL = { POS: posPulse, CHROM: chromPulse, GREEN: greenPulse, MIX: function (R, G, B) { return mixPulse(R, G, B, opts.mix_no_bg ? null : bgRef, valid); } };
    var METHODS = {}, THIRD = opts.third || 'MIX';
    ['POS', 'CHROM', THIRD].forEach(function (m) { METHODS[m] = ALL[m]; });
    var sets = usable.map(function (nm) { return { name: nm, c: areas[nm] }; });
    if (usable.length > 1) sets.push({ name: 'all', c: all });
    var cands = [];
    sets.forEach(function (s) {
      Object.keys(METHODS).forEach(function (m) {
        var x = METHODS[m](s.c.R, s.c.G, s.c.B);
        var wh = whiten(slidingSpectra(x, sliceOk), sliceOk);
        if (wh) cands.push({ area: s.name, method: m, x: x, W: wh.W, peak: wh.peak });
      });
    });

    // evidence of one group of candidates: their whitened spectra averaged, clearer candidates counting more
    function groupEvidence(list) {
      var wsum = 0, R = [], tq, b;
      list.forEach(function (c) { c._w = Math.max(c.peak - 1.5, 0.05); wsum += c._w; });
      for (tq = 0; tq < T; tq++) {
        var r = new Float64Array(NB);
        if (sliceOk[tq]) list.forEach(function (c) { for (b = 0; b < NB; b++) r[b] += c._w * c.W[tq][b]; });
        for (b = 0; b < NB; b++) r[b] /= wsum;
        R.push(r);
      }
      return R;
    }
    // total evidence = sum over the readings of log(1 + evidence), plus the weak prior spread over the slices
    function combine(groups) {
      var out = [];
      for (var tq = 0; tq < T; tq++) {
        var f = new Float64Array(NB);
        if (sliceOk[tq]) {
          for (var b = 0; b < NB; b++) {
            var s = 0;
            for (var g = 0; g < groups.length; g++) s += Math.log(1 + groups[g][tq][b]);
            f[b] = s + 6 * LOG_PRIOR[b] / T;
          }
        }
        out.push(f);
      }
      return out;
    }
    var byMethod = {};
    Object.keys(METHODS).forEach(function (m) { byMethod[m] = groupEvidence(cands.filter(function (c) { return c.method === m; })); });
    var F = combine([byMethod.POS, byMethod.CHROM, byMethod[THIRD]]);
    var used = [];
    for (ti = 0; ti < T; ti++) if (sliceOk[ti]) used.push(ti);
    var path = followPath(F), hrT = pathRates(F, path);

    // best path that stays within `width` bpm of a given centre line (bins per slice)
    function pathNear(centre, width) {
      var wdt = Math.round(width / STEP);
      var M = F.map(function (f, q) {
        var m = new Float64Array(NB).fill(-5);
        for (var b = Math.max(0, centre[q] - wdt); b <= Math.min(NB - 1, centre[q] + wdt); b++) m[b] = f[b];
        return m;
      });
      return followPath(M);
    }
    function methodPower(m, pth) {       // average whitened power of one reading along a path
      return mean(used.map(function (q) { return Math.max(byMethod[m][q][pth[q]], byMethod[m][q][Math.max(0, pth[q] - 1)], byMethod[m][q][Math.min(NB - 1, pth[q] + 1)]); }));
    }

    // ---- octave check. A pulse has a rhythm at twice its rate (its second harmonic) but never at half its rate
    // or at one and a half times its rate. So if a rhythm sits at exactly half the chosen rate, moves with it,
    // and is clear in at least two of the three readings, the lower one is the heart rate and the chosen one
    // was its harmonic. "Clear" means: at least 3 times the noise floor and at least half as strong as the
    // chosen rate, or at least 2.5 times the noise floor together with a rhythm at one and a half times the
    // chosen rate (which is then the third harmonic of the true rate).
    res.octave_corrected = false;
    var halfPath = new Int32Array(T), halfInBand = true;
    for (ti = 0; ti < T; ti++) {
      var hb = Math.round((hrT[ti] / 2) / STEP) - BIN_LO;
      if (hb < 3) { halfInBand = false; break; }
      // strongest bin within about 1 bpm of exactly half the chosen rate
      var bb = hb;
      for (var z = hb - 2; z <= hb + 2; z++) if (F[ti][z] > F[ti][bb]) bb = z;
      halfPath[ti] = bb;
    }
    if (halfInBand) {
      // the same test at one and a half times the chosen rate: a pulse has nothing there either,
      // but if the chosen rate is really the second harmonic, the third harmonic sits exactly there
      var oneHalfPath = new Int32Array(T), oneHalfInBand = true;
      for (ti = 0; ti < T; ti++) {
        var ob = Math.round((hrT[ti] * 1.5) / STEP) - BIN_LO;
        if (ob > NB - 4) { oneHalfInBand = false; break; }
        var ob2 = ob;
        for (var z2 = ob - 2; z2 <= ob + 2; z2++) if (F[ti][z2] > F[ti][ob2]) ob2 = z2;
        oneHalfPath[ti] = ob2;
      }
      var clearIn = 0, dbg = { half: [], main: [], onehalf: [] };
      ['POS', 'CHROM', THIRD].forEach(function (m) {
        var ph = methodPower(m, halfPath), pm = methodPower(m, path), po = oneHalfInBand ? methodPower(m, oneHalfPath) : 0;
        dbg.half.push(round1(ph)); dbg.main.push(round1(pm)); dbg.onehalf.push(round1(po));
        if ((ph >= (opts.halfMin || 3.0) && ph >= 0.5 * pm) || (ph >= (opts.halfMin || 2.5) && po >= 2.5)) clearIn++;
      });
      if (opts.debug) res.debug_octave = dbg;
      if (clearIn >= 2) { path = halfPath; hrT = pathRates(F, path); res.octave_corrected = true; }
    }
    var hrSpec = mean(used.map(function (q) { return hrT[q]; }));

    // ---- how clear is it? evidence on the path against the best path anywhere else
    // (10 bpm or more away, and not the pulse's own second harmonic)
    var onPath = mean(used.map(function (q) { return F[q][path[q]]; }));
    var masked = F.map(function (f, q) {
      var m = new Float64Array(f), wdt = Math.round(10 / STEP), b;
      for (b = Math.max(0, path[q] - wdt); b <= Math.min(NB - 1, path[q] + wdt); b++) m[b] = -5;
      var h2 = Math.round(2 * hrT[q] / STEP) - BIN_LO;
      for (b = Math.max(0, h2 - wdt); b <= Math.min(NB - 1, h2 + wdt); b++) m[b] = -5;
      return m;
    });
    var rivalPath = followPath(masked);
    var rival = mean(used.map(function (q) { return F[q][rivalPath[q]]; }));
    var margin = onPath - rival;

    // ---- does each reading, and each skin area, find the same rate on its own?
    function agreement(R) {
      var p = followPath(R), r = pathRates(R, p), hits = 0;
      used.forEach(function (q) { if (Math.abs(r[q] - hrT[q]) <= 5) hits++; });
      return hits / used.length;
    }
    var vote = {};
    Object.keys(METHODS).forEach(function (m) { vote[m] = agreement(combine([byMethod[m]])); });
    var votes = (vote.POS >= 0.6 ? 1 : 0) + (vote.CHROM >= 0.6 ? 1 : 0) + (vote[THIRD] >= 0.6 ? 1 : 0);
    var areaAgree = 0;
    usable.forEach(function (nm) {
      var groups = Object.keys(METHODS).map(function (m) { return groupEvidence(cands.filter(function (c) { return c.area === nm && c.method === m; })); });
      if (agreement(combine(groups)) >= 0.6) areaAgree++;
    });

    // ---- best single pulse signal for beat timing: candidates weighted by their evidence on the path
    var pulse = new Float64Array(N), wtot = 0, bestOn = 0;
    cands.forEach(function (c) {
      c.on = mean(used.map(function (q) { return Math.max(c.W[q][path[q]], c.W[q][Math.max(0, path[q] - 1)], c.W[q][Math.min(NB - 1, path[q] + 1)]); }));
      if (c.on > bestOn) bestOn = c.on;
    });
    cands.forEach(function (c) {
      if (c.on < 0.4 * bestOn) return;
      var sd = std(c.x) || 1;
      for (var q = 0; q < N; q++) pulse[q] += c.on * c.x[q] / sd;
      wtot += c.on;
    });
    for (i = 0; i < N; i++) pulse[i] /= (wtot || 1);
    var strengthDb = 10 * Math.log10(Math.max(bestOn, 1e-6));     // pulse above the noise floor, decibels

    // ---- beats
    var hrLo = Math.min.apply(null, used.map(function (q) { return hrT[q]; }));
    var hrHi = Math.max.apply(null, used.map(function (q) { return hrT[q]; }));
    // Samples trusted for timing single beats: usable signal, not within 2 s of either end of the scan
    // (the filter has nothing to lean on there), and not within 0.4 s of a dropped frame (the pulse wave
    // is filled in across the hole, which shifts the beats next to it; the forehead and the cheeks share that error).
    var timingOk = new Uint8Array(valid), endGuard = Math.round(2 * FS), gapGuard = Math.round(0.4 * FS);
    for (i = 0; i < Math.min(N, endGuard); i++) { timingOk[i] = 0; timingOk[N - 1 - i] = 0; }
    for (i = 1; i < n; i++) {
      if (t[i] - t[i - 1] > 1.6 * medGap) {
        var g0 = Math.floor((t[i - 1] - t[0]) / 1000 * FS) - gapGuard, g1 = Math.ceil((t[i] - t[0]) / 1000 * FS) + gapGuard;
        for (k = Math.max(0, g0); k <= Math.min(N - 1, g1); k++) timingOk[k] = 0;
      }
    }
    // every beat in usable signal counts for the heart rate; only the trusted ones count for the variation readings
    var beatsAll = findBeats(pulse, valid, hrLo / 60, hrHi / 60, hrT, T, L, hop);
    var counted = beatsAll ? intervalStats(beatsAll.times, beatsAll.clean, beatsAll.trusted) : null;
    var beatGap = counted ? Math.abs(counted.mean_hr - hrSpec) : null;
    var beats = findBeats(pulse, timingOk, hrLo / 60, hrHi / 60, hrT, T, L, hop);
    var hrv = beats ? intervalStats(beats.times, beats.clean, beats.trusted) : null;
    var tn = beats ? timingNoise(pulse, hrLo / 60, hrHi / 60, hrSpec / 60) : null;   // how precisely the beats can be timed

    // ---- the same beats timed twice, from two separate patches of skin: the first skin area and the others (see crossStats)
    function pulseOf(areaNames) {
      var list = cands.filter(function (c) { return areaNames.indexOf(c.area) >= 0; }), top = 0, w = 0, out = new Float64Array(N), q;
      list.forEach(function (c) { if (c.on > top) top = c.on; });
      list.forEach(function (c) {
        if (c.on < 0.4 * top) return;
        var sd = std(c.x) || 1;
        for (q = 0; q < N; q++) out[q] += c.on * c.x[q] / sd;
        w += c.on;
      });
      if (!w) return null;
      for (q = 0; q < N; q++) out[q] /= w;
      return out;
    }
    var cross = null;
    if (usable.length >= 2) {
      var pulseA = pulseOf([usable[0]]), pulseB = pulseOf(usable.slice(1));
      var beatsA = pulseA ? findBeats(pulseA, timingOk, hrLo / 60, hrHi / 60, hrT, T, L, hop) : null;
      var beatsB = pulseB ? findBeats(pulseB, timingOk, hrLo / 60, hrHi / 60, hrT, T, L, hop) : null;
      if (beatsA && beatsB) cross = crossStats(beatsA, beatsB);
      if (opts.debug) res.debug_beats = { a: beatsA ? beatsA.times : null, b: beatsB ? beatsB.times : null, fused: beats ? beats.times : null };
    }

    // heart rate over the whole scan = beats counted divided by time when the beats are clean, else the path average
    var hr = hrSpec, hrSource = 'path';
    // (and single beats can be timed to 60 ms or better; with a weaker pulse the followed rate is the more exact of the two)
    if (counted && counted.clean_share >= 0.9 && beatGap <= 3 && tn && tn.sigma_ms <= 60) { hr = counted.mean_hr; hrSource = 'beats'; }

    // ---- quality grade
    res.quality = {
      margin: round1(margin * 100) / 100,       // evidence on the pulse path minus the best rival path
      strength_db: round1(strengthDb),          // pulse above the noise floor
      readings_agree: votes,                    // of 3: POS, CHROM and the least-noise mix
      areas_agree: areaAgree, areas_used: usable.length,
      beat_gap_bpm: beatGap == null ? null : round1(beatGap),
      beat_timing_error_ms: tn ? round1(tn.sigma_ms) : null,   // typical error in timing one beat, from the noise next to the pulse
      vote_pos: round1(vote.POS * 100) / 100, vote_chrom: round1(vote.CHROM * 100) / 100, vote_green: round1(vote[THIRD] * 100) / 100      // the third reading (the least-noise mix; the name is kept from version 1)
    };
    // When is a reading shown? Three things must hold together:
    //   1. margin: the pulse path stands clear of the best path anywhere else in the range
    //      (1.6 or more = High, 1.3 or more = Medium)
    //   2. at least 2 of the 3 separate sets of skin find the same rate on their own
    //   3. at least 2 of the 3 ways of reading the pulse find it too
    // How these numbers were set (tests/signal_bench.js): 2,300 made-up scans with camera noise and movement
    // of the size measured on real devices, but with no pulse at all, gave no reading under this rule; the
    // nearest came to a margin of 1.18. Made-up scans with a weak pulse that passed the rule were all
    // within 3 bpm of the true rate.
    // Low = no reading is given; the person is asked to scan again.
    var beatsTimed = !!(tn && tn.sigma_ms <= 60);
    // Counting beats is a further check on the rate, but only when single beats can be timed (to 60 ms or
    // better): with a weak pulse the count is noise, and the followed rate stands on its own.
    var grade = 'Low', gapOk = beatGap == null || !beatsTimed || beatGap <= 4;
    var setsNeeded = Math.min(2, usable.length);
    if (margin >= (opts.marginHigh || 1.6) && areaAgree >= setsNeeded && votes >= 2 && gapOk) grade = 'High';
    else if (margin >= (opts.marginMedium || 1.3) && areaAgree >= setsNeeded && votes >= 2 && gapOk) grade = 'Medium';
    res.grade = grade;
    res.hr_source = hrSource;
    res.hr_track = Array.prototype.map.call(hrT, round1);
    if (grade === 'Low') { res.reason = 'no_clear_pulse'; res.hr_unconfirmed = round1(hr); return res; }

    res.ok = true;
    res.heart_rate = round1(hr);
    var early = used.filter(function (z) { return z <= 5; }), late = used.filter(function (z) { return z >= T - 6; });
    res.heart_rate_start = early.length ? round1(mean(early.map(function (z) { return hrT[z]; }))) : null;
    res.heart_rate_end = late.length ? round1(mean(late.map(function (z) { return hrT[z]; }))) : null;

    // ---- heart rate variability
    // Timing error makes the heartbeat gaps look more varied than they are, so SDNN and RMSSD taken
    // straight from the beat times read too high. Two separate corrections are made and then averaged:
    //   1. from the noise next to the pulse (timingNoise): takes off what that noise adds. It can take off
    //      a little too much, because very fast true variation looks like noise in the spectrum.
    //   2. from the forehead against the cheeks (crossStats): keeps only what both patches of skin agree on.
    //      It can leave a little too much, because noise that both patches share is kept.
    // On test scans with known heartbeats the first reads slightly low, the second slightly high, and
    // their average sits on the true value.
    // A reading is shown only when its expected error is small:
    //   SDNN and the stress index: expected error 4 ms or less (a beat timing error of roughly 16 ms or less)
    //   RMSSD and pNN50: expected error 3 ms or less (roughly 7 ms or less; gap-to-gap changes are hit
    //   three times as hard by timing error), and the two corrections must agree with each other
    // On 1,000 test scans with known heartbeats, SDNN shown under this rule was on average 3.4 ms from the
    // true value, and the stress level matched in 5 of 6 scans and was never more than one level away.
    // The rule uses the expected error for a typical person (SDNN 35 ms, RMSSD 25 ms), so whether a
    // reading is shown depends on the scan quality only and never on the reading itself.
    res.beat_times_s = beatsAll ? beatsAll.times.map(function (v) { return Math.round(v * 1000) / 1000; }) : [];
    res.beats_clean_share = counted ? round1(counted.clean_share * 100) / 100 : 0;
    if (hrv && tn) {
      var G = tn.gap_var, C = tn.change_var, K = hrv.n, P = Math.max(hrv.changes.length, 1);
      var sdnn2 = hrv.sdnn * hrv.sdnn - G, rmssd2 = hrv.rmssd * hrv.rmssd - C;
      var sdnnN = sdnn2 > 0 ? Math.sqrt(sdnn2) : 0, rmssdN = rmssd2 > 0 ? Math.sqrt(rmssd2) : 0;
      // expected error = square root of ((4 x true value squared x added amount + 2 x added amount squared) / number of gaps
      //                  + (0.3 x added amount) squared), divided by (2 x true value); 0.3 is how well the noise level is known
      var uS = Math.sqrt((4 * 35 * 35 * G + 2 * G * G) / K + 0.09 * G * G) / 70;
      var uR = Math.sqrt((4 * 25 * 25 * C + 2 * C * C) / P + 0.09 * C * C) / 50;
      var twoOk = cross && cross.n >= 25;
      var sdnn = twoOk ? (sdnnN + cross.sdnn) / 2 : sdnnN, rmssd = twoOk ? (rmssdN + cross.rmssd) / 2 : 0;
      res.hrv_check = {
        gaps_used: K, timing_error_ms: round1(tn.sigma_ms), pulse_over_noise_db: round1(tn.snr_db),
        sdnn_before_ms: round1(hrv.sdnn), sdnn_from_noise_ms: round1(sdnnN), sdnn_from_two_patches_ms: twoOk ? round1(cross.sdnn) : null,
        sdnn_ms: round1(sdnn), sdnn_expected_error_ms: round1(uS),
        rmssd_before_ms: round1(hrv.rmssd), rmssd_from_noise_ms: round1(rmssdN), rmssd_from_two_patches_ms: twoOk ? round1(cross.rmssd) : null,
        rmssd_ms: round1(rmssd), rmssd_expected_error_ms: round1(uR),
        two_patches: cross ? { gaps_used: cross.n, disagreement_ms: round1(cross.timing_error) } : null
      };
      var sdnnAgree = !twoOk || Math.abs(sdnnN - cross.sdnn) <= Math.max(opts.sdnnGap || 8, 0.3 * sdnn);
      if (grade === 'High' && hrv.clean_share >= 0.9 && K >= (opts.hrvMinGaps || 30) && sdnn > 0 && sdnnAgree && uS <= (opts.sdnnLimit || 4)) {
        var pull = Math.min(1, sdnn / hrv.sdnn), mg = hrv.mean_ibi;
        // stress index from the gaps pulled towards their mean until their spread equals the corrected SDNN
        var si = baevsky(hrv.kept.map(function (v) { return mg + (v - mg) * pull; }));
        res.hrv = { beats: K, mean_interval_ms: Math.round(mg), sdnn_ms: round1(sdnn), stress_index: round1(si.index), stress_level: si.level };
        if (twoOk && rmssd > 0 && uR <= (opts.rmssdLimit || 3) && Math.abs(rmssdN - cross.rmssd) <= Math.max(opts.rmssdGap || 8, 0.3 * rmssd)) {
          var pull2 = Math.min(1, rmssd / hrv.rmssd), over = 0;
          // pNN50 from the gap-to-gap changes scaled down by the same share as RMSSD
          hrv.changes.forEach(function (v) { if (Math.abs(v * pull2) > 50) over++; });
          res.hrv.rmssd_ms = round1(rmssd); res.hrv.pnn50_pct = round1(100 * over / P);
        }
      }
    }

    // ---- breathing rate (see breathingRate for when a rate is given)
    res.breathing = breathingRate({ lum: lum, valid: valid, beats: beats, hrv: hrv, gy: gy, gs: gs, fromCells: !!(scan.cells && scan.cells.data) });
    if (opts.hide_breathing && res.breathing) { res.breathing.candidate = res.breathing.ok ? res.breathing.rate : null; res.breathing.ok = false; res.breathing.held_back = true; }

    // ---- oxygen level, estimate only (see oxygenEstimate)
    res.spo2_estimate = oxygenEstimate(all, valid, hrLo, hrHi);
    return res;
  }

  // ------------------------------------------------------------------ beat timing
  // Band used for timing the beats: the heart-rate range with room for beat-to-beat variation on both sides.
  function timingBand(fLo, fHi) { return [Math.max(0.6, fLo * 0.62), Math.min(3.8, fHi * 1.45)]; }

  /*
   * How precisely can the beats be timed?
   *
   * Noise that sits next to the pulse in the spectrum pushes the top of each pulse wave a little early
   * or late. Its size follows from how far the pulse stands above that noise:
   *   timing error of one beat, in seconds
   *     = square root of (noise power inside the timing band divided by (2 x pulse power))
   *       divided by (2 x pi x heart rate in beats a second)
   * The noise level is read from the part of the timing band away from the pulse (0.3 beats a second
   * clear of the followed heart rate on both sides), so it covers every kind of noise in the picture,
   * including noise that the forehead and the cheeks share (hand tremor, light changes).
   *
   * Timing error makes the heartbeat gaps look more varied than they are. By how much:
   *   added to the spread of the gaps, squared            = 2 x error squared x (1 - r1)
   *   added to the gap-to-gap changes, squared            = error squared x (6 - 8 x r1 + 2 x r2)
   * where r1 and r2 are how alike the errors of beats one and two apart are. They follow from where in
   * the band the noise sits: noise close to the heart rate gives neighbouring beats the same error,
   * noise near the edges of the band pushes neighbouring beats in opposite directions.
   * These two amounts are taken off SDNN squared and RMSSD squared in analyze().
   */
  function timingNoise(pulse, fLo, fHi, f0) {
    var band = timingBand(fLo, fHi), f1 = band[0], f2 = band[1], EDGE = 0.12;
    var N = pulse.length, m = nextPow2(N) * 2, re = new Float64Array(m), im = new Float64Array(m), w = hann(N), mu = mean(pulse), i, k;
    for (i = 0; i < N; i++) re[i] = (pulse[i] - mu) * w[i];
    fft(re, im, false);
    var df = FS / m, b1 = Math.ceil(f1 / df), b2 = Math.floor(f2 / df);
    var sLo = Math.max(b1, Math.round((fLo - 0.3) / df)), sHi = Math.min(b2, Math.round((fHi + 0.3) / df));
    function pw(q) { return re[q] * re[q] + im[q] * im[q]; }
    // noise level below and above the pulse, each from the middle value of the noise power there
    // (the middle value of noise power is 0.69 of its average)
    var below = [], above = [];
    for (k = Math.max(1, Math.ceil((f1 - EDGE) / df)); k < sLo; k++) below.push(pw(k));
    for (k = sHi + 1; k <= Math.floor(Math.min(f2 + EDGE, 2 * fLo - 0.35) / df); k++) above.push(pw(k));
    if (below.length < 6 && above.length < 6) return null;
    var nBelow = below.length >= 6 ? median(below) / Math.LN2 : null, nAbove = above.length >= 6 ? median(above) / Math.LN2 : null;
    if (nBelow == null) nBelow = nAbove;
    if (nAbove == null) nAbove = nBelow;
    // noise level at every frequency of the band: the level below, the level above, and a straight line between them under the pulse
    function level(q) { return q < sLo ? nBelow : q > sHi ? nAbove : nBelow + (nAbove - nBelow) * (q - sLo) / Math.max(sHi - sLo, 1); }
    // how much of each frequency the timing filter lets through (soft edges 0.12 wide)
    function pass(f) {
      if (f <= f1 - EDGE || f >= f2 + EDGE) return 0;
      var g = f < f1 ? 0.5 - 0.5 * Math.cos(Math.PI * (f - (f1 - EDGE)) / EDGE) : f > f2 ? 0.5 + 0.5 * Math.cos(Math.PI * (f - f2) / EDGE) : 1;
      return g * g;
    }
    var ps = 0, pn = 0, c1 = 0, c2 = 0;
    for (k = Math.max(1, Math.ceil((f1 - EDGE) / df)); k <= Math.floor((f2 + EDGE) / df); k++) {
      var f = k * df, g2 = pass(f), nk = level(k) * g2, x = 2 * Math.PI * (f - f0) / f0;
      pn += nk; c1 += nk * Math.cos(x); c2 += nk * Math.cos(2 * x);
      if (k >= sLo && k <= sHi) ps += pw(k) - level(k);
    }
    if (!(ps > 0) || !(pn > 0)) return null;
    var sigma = Math.sqrt(pn / (2 * ps)) / (2 * Math.PI * f0), r1 = c1 / pn, r2 = c2 / pn;
    var s2 = sigma * sigma * 1e6;                   // in milliseconds squared
    return { sigma_ms: 1000 * sigma, r1: r1, r2: r2, gap_var: 2 * s2 * (1 - r1), change_var: s2 * (6 - 8 * r1 + 2 * r2), snr_db: 10 * Math.log10(ps / pn) };
  }

  function findBeats(pulse, valid, fLo, fHi, hrT, T, L, hop) {
    var N = pulse.length;
    var band = timingBand(fLo, fHi), f1 = band[0], f2 = band[1];
    var x = bandpass(pulse, FS, f1, f2, 0.12);
    // analytic signal (FFT, negative frequencies removed) gives the phase of the pulse at every sample
    var m = nextPow2(N), re = new Float64Array(m), im = new Float64Array(m), i;
    for (i = 0; i < N; i++) re[i] = x[i];
    fft(re, im, false);
    for (i = 1; i < m / 2; i++) { re[i] *= 2; im[i] *= 2; }
    for (i = m / 2 + 1; i < m; i++) { re[i] = 0; im[i] = 0; }
    fft(re, im, true);
    var ph = new Float64Array(N), last = 0, turns = 0;
    for (i = 0; i < N; i++) {
      var a = Math.atan2(im[i], re[i]);
      if (i > 0) { var d = a - last; if (d < -Math.PI) turns++; else if (d > Math.PI) turns--; }
      last = a; ph[i] = a + 2 * Math.PI * turns;
    }
    // a beat is counted each time the phase passes a whole turn (the top of each pulse wave)
    var times = [], ok = [], edge = Math.round(1.0 * FS);
    for (i = Math.max(1, edge); i < N - edge; i++) {
      var k0 = Math.floor(ph[i - 1] / (2 * Math.PI)), k1 = Math.floor(ph[i] / (2 * Math.PI));
      if (k1 > k0 && ph[i] > ph[i - 1]) {
        var frac = (k1 * 2 * Math.PI - ph[i - 1]) / (ph[i] - ph[i - 1]);
        times.push((i - 1 + frac) / FS);
        ok.push(valid[i] && valid[i - 1] ? 1 : 0);
      }
    }
    if (times.length < 8) return null;
    // an interval is clean when both of its beats are in usable signal and its length fits the local rate
    var clean = [], trusted = 0;
    for (i = 1; i < times.length; i++) {
      var ibi = times[i] - times[i - 1];
      var sl = clamp(Math.round((times[i] * FS - L / 2) / hop), 0, T - 1);
      var expect = 60 / hrT[sl];
      if (ok[i] && ok[i - 1]) trusted++;
      clean.push(ok[i] && ok[i - 1] && ibi > 0.62 * expect && ibi < 1.5 * expect ? 1 : 0);
    }
    return { times: times, clean: clean, trusted: trusted };
  }

  function intervalStats(times, clean, trusted) {
    var ibis = [], i;
    for (i = 1; i < times.length; i++) if (clean[i - 1]) ibis.push((times[i] - times[i - 1]) * 1000);
    if (ibis.length < 8) return null;
    // drop intervals far from the typical one (a missed or extra beat)
    var med = median(ibis), kept = [], keptIdx = [], pairs = [];
    for (i = 1; i < times.length; i++) {
      if (!clean[i - 1]) continue;
      var v = (times[i] - times[i - 1]) * 1000;
      if (Math.abs(v - med) <= 0.3 * med) { kept.push(v); keptIdx.push(i); }
    }
    if (kept.length < 8) return null;
    for (i = 1; i < kept.length; i++) if (keptIdx[i] === keptIdx[i - 1] + 1) pairs.push(kept[i] - kept[i - 1]);
    var sq = 0, over50 = 0;
    for (i = 0; i < pairs.length; i++) { sq += pairs[i] * pairs[i]; if (Math.abs(pairs[i]) > 50) over50++; }
    var out = {
      n: kept.length, kept: kept, changes: pairs,
      clean_share: kept.length / Math.max(trusted || (times.length - 1), 1),   // of the gaps in trusted signal, the share that were kept
      mean_ibi: mean(kept),
      mean_hr: 60000 / mean(kept),
      sdnn: std(kept),
      rmssd: pairs.length ? Math.sqrt(sq / pairs.length) : NaN,
      pnn50: pairs.length ? 100 * over50 / pairs.length : NaN
    };
    var si = baevsky(kept);
    out.stress_index = si.index; out.stress_level = si.level;
    return out;
  }

  // Baevsky stress index = (% of heartbeat gaps in the most common 50 ms band)
  //        divided by (2 x the most common gap in seconds x (longest gap - shortest gap, in seconds))
  // Under 50 low, 50 to 150 normal, 151 to 500 elevated, above 500 high.
  function baevsky(gaps) {
    var bins = {}, bestBin = null, bestCount = 0;
    gaps.forEach(function (v) {
      var bb = Math.floor(v / 50);
      bins[bb] = (bins[bb] || 0) + 1;
      if (bins[bb] > bestCount || (bins[bb] === bestCount && bb < bestBin)) { bestCount = bins[bb]; bestBin = bb; }
    });
    var mo = (bestBin * 50 + 25) / 1000, amo = 100 * bestCount / gaps.length;
    var range = Math.max((Math.max.apply(null, gaps) - Math.min.apply(null, gaps)) / 1000, 0.01);
    var index = amo / (2 * mo * range);
    return { index: index, level: index < 50 ? 'Low' : index <= 150 ? 'Normal' : index <= 500 ? 'Elevated' : 'High' };
  }

  /*
   * Variation between heartbeats, measured twice.
   *
   * The forehead and the cheeks each give their own list of beat times (a and b). The heart is the
   * same for both, but the camera noise in the two patches of skin is separate. So what the two lists
   * agree on is the heartbeat itself, and what they disagree on is timing error.
   *
   * A plain SDNN or RMSSD from one list comes out too high, because every timing error adds spread.
   * Here they are worked out from the two lists together, so that the error of one list cancels:
   *   SDNN squared  = average of (gap in list A - its mean) x (gap in list B - its mean)
   *   RMSSD squared = average of (change from one gap to the next in list A) x (the same change in list B)
   *
   * How far the result can be trusted follows from how much the two lists disagree:
   *   uncertainty of SDNN squared = square root of ((SDNN squared x disagreement + disagreement squared / 4) / number of gaps)
   * where "disagreement" is the average squared difference between the two lists (and the same for RMSSD).
   *
   * pNN50 and the stress index are worked out from the average of the two lists after pulling its
   * gaps towards their mean until their spread equals the SDNN (or RMSSD) found above.
   */
  function crossStats(a, b) {
    var ta = a.times, tb = b.times, i, j = 0, match = new Int32Array(ta.length), offs = [];
    // pair each beat of A with the beat of B closest to it
    for (i = 0; i < ta.length; i++) {
      while (j + 1 < tb.length && Math.abs(tb[j + 1] - ta[i]) <= Math.abs(tb[j] - ta[i])) j++;
      match[i] = j; offs.push(tb[j] - ta[i]);
    }
    var off = median(offs);
    // a gap counts when its two beats pair with two neighbouring beats of B and both gaps are clean
    var IA = [], IB = [], at = [];
    for (i = 0; i + 1 < ta.length; i++) {
      var j0 = match[i], j1 = match[i + 1];
      if (j1 !== j0 + 1 || !a.clean[i] || !b.clean[j0]) continue;
      var ga = ta[i + 1] - ta[i];
      if (Math.abs(tb[j0] - ta[i] - off) > 0.25 * ga || Math.abs(tb[j1] - ta[i + 1] - off) > 0.25 * ga) continue;
      IA.push(ga * 1000); IB.push((tb[j1] - tb[j0]) * 1000); at.push(i);
    }
    if (IA.length < 12) return null;
    // drop gaps far from the typical one (a missed or an extra beat)
    var med = median(IA.concat(IB)), keep = [];
    for (i = 0; i < IA.length; i++) if (Math.abs(IA[i] - med) <= 0.3 * med && Math.abs(IB[i] - med) <= 0.3 * med) keep.push(i);
    var K = keep.length;
    if (K < 12) return null;
    var mA = 0, mB = 0;
    keep.forEach(function (q) { mA += IA[q]; mB += IB[q]; });
    mA /= K; mB /= K;
    var cov = 0, vE = 0, avg = [];
    keep.forEach(function (q) {
      cov += (IA[q] - mA) * (IB[q] - mB);
      var e = (IA[q] - mA) - (IB[q] - mB);
      vE += e * e;
      avg.push((IA[q] + IB[q]) / 2);
    });
    cov /= (K - 1); vE /= (K - 1);
    // changes from one gap to the next, between neighbouring gaps only
    var S = 0, vD = 0, P = 0, dAvg = [];
    for (i = 1; i < K; i++) {
      var q0 = keep[i - 1], q1 = keep[i];
      if (at[q1] !== at[q0] + 1) continue;
      var dA = IA[q1] - IA[q0], dB = IB[q1] - IB[q0];
      S += dA * dB; vD += (dA - dB) * (dA - dB); dAvg.push((dA + dB) / 2); P++;
    }
    if (P < 10) return null;
    S /= P; vD /= P;
    var sdnn = Math.sqrt(Math.max(cov, 0)), rmssd = Math.sqrt(Math.max(S, 0));
    var sdnnPlain = std(avg), sq = 0;
    dAvg.forEach(function (v) { sq += v * v; });
    var rmssdPlain = Math.sqrt(sq / P);
    var seCov = Math.sqrt((Math.max(cov, 0) * vE + vE * vE / 4) / K), seS = Math.sqrt((Math.max(S, 0) * vD + vD * vD / 4) / P);
    // gaps pulled towards their mean until their spread equals the SDNN found above
    var mAvg = mean(avg), pull = sdnnPlain > 0 ? Math.min(1, sdnn / sdnnPlain) : 0;
    var si = baevsky(avg.map(function (v) { return mAvg + (v - mAvg) * pull; }));
    var pull2 = rmssdPlain > 0 ? Math.min(1, rmssd / rmssdPlain) : 0, over = 0;
    dAvg.forEach(function (v) { if (Math.abs(v * pull2) > 50) over++; });
    return {
      n: K, mean_gap: (mA + mB) / 2,
      sdnn: sdnn, rmssd: rmssd, sdnn_plain: sdnnPlain, rmssd_plain: rmssdPlain,
      u_sdnn: seCov / (2 * Math.max(sdnn, 5)), u_rmssd: seS / (2 * Math.max(rmssd, 5)),
      timing_error: Math.sqrt(vE) / 2,
      pnn50: 100 * over / P, stress_index: si.index, stress_level: si.level
    };
  }

  // ------------------------------------------------------------------ oxygen level, estimate only
  // A camera with red, green and blue cannot measure oxygen the way a pulse oximeter does (which uses red and
  // infra-red light through a finger). The published estimate for phone cameras is used here:
  //   oxygen % = 100 - 5 x (size of the pulse in red, as a share of the red level,
  //                         divided by the size of the pulse in blue, as a share of the blue level)
  // The size of the pulse is taken as the swing of the colour in a narrow band around the followed heart
  // rate. The two numbers 100 and 5 were fitted for a finger on a phone camera, not for a face, so this is
  // an estimate and is shown as one. It is given only when the answer lies between 94 and 100: outside that
  // the formula has most likely failed (with a weak pulse the ratio is mostly noise). So it cannot show a
  // low oxygen level. On 380 synthetic scans it gave 93 to 98, mostly 95 and 96, whatever the true level.
  function oxygenEstimate(c, valid, hrLo, hrHi) {
    var f1 = Math.max(0.6, (hrLo - 6) / 60), f2 = Math.min(3.8, (hrHi + 6) / 60), L = Math.round(1.6 * FS), N = c.R.length, i;
    function swing(x) {
      var slow = runningMean(x, L), y = new Float64Array(N), sum = 0, sum2 = 0, cnt = 0;
      for (i = 0; i < N; i++) y[i] = x[i] / (slow[i] || 1) - 1;
      y = bandpass(y, FS, f1, f2, 0.1);
      for (i = 0; i < N; i++) if (valid[i]) { sum += y[i]; sum2 += y[i] * y[i]; cnt++; }
      return cnt > 100 ? Math.sqrt(Math.max(sum2 / cnt - (sum / cnt) * (sum / cnt), 0)) : 0;
    }
    var red = swing(c.R), blue = swing(c.B);
    if (!(red > 0) || !(blue > 0)) return null;
    var ratio = red / blue, value = 100 - 5 * ratio;
    var whole = Math.round(value);
    return { ratio: Math.round(ratio * 1000) / 1000, value: whole >= 94 && whole <= 100 ? whole : null };
  }

  // ------------------------------------------------------------------ breathing
  // Breathing shows up four ways:
  //   face size           the face comes a little nearer and moves away again with each breath
  //                       (used only with the cell capture of track.js, which follows size closely enough)
  //   head rise and fall  the head rises and falls slightly with each breath
  //   beat intervals      the heartbeat gaps lengthen and shorten with each breath (needs clean beats)
  //   brightness          the brightness of the face drifts with each breath
  // Each gives a spectrum between 9 and 30 breaths a minute. (Slower rhythms are left out on purpose:
  // the camera's own exposure drift and the body's 10-second blood pressure rhythm both sit near 6 a minute.)
  //
  // A sign counts when
  //   - at least 0.45 of its slow movement sits within 1.5 a minute of its strongest rhythm (share),
  //   - the first two thirds and the last two thirds of the scan give that rhythm within 1.5 a minute (drift),
  //   - and the rhythm is 10.5 a minute or faster (at the slow end of the range a drifting head looks the same).
  // A rate is given when two signs that count agree within 1.5 a minute and at least one of them is a
  // movement sign (face size, head rise and fall); or when head rise and fall counts on its own with a
  // share of 0.65 or more.
  //
  // How this was checked: 400 synthetic scans with a known breathing rate of 10 to 23 a minute: a rate was
  // given for 334, the largest error was 0.7. Fifteen realistic test videos, in which slow head drift is far
  // stronger than the breathing movement: no rate given. The first real scan (2026-12-02): face size and
  // brightness both at 21 a minute. Until more real scans have been checked against counted breaths, the
  // page shows the rate marked as an estimate.
  function breathingRate(d) {
    var fsB = 4, lo = 0.15, hi = 0.5, sources = [], i;
    var MIN_SHARE = 0.45, MAX_DRIFT = 1.5, MIN_RATE = 10.5, AGREE = 1.5, ALONE = 0.65;
    function spectrum(x, noParts) {
      var n = x.length, m = 2048, re = new Float64Array(m), im = new Float64Array(m), w = hann(n), mu = mean(x), q;
      if (n < 40) return null;
      for (q = 0; q < n; q++) re[q] = (x[q] - mu) * w[q];
      fft(re, im, false);
      var b0 = Math.ceil(lo / fsB * m), b1 = Math.floor(hi / fsB * m), p = [], tot = 0;
      for (q = b0; q <= b1; q++) { var v = re[q] * re[q] + im[q] * im[q]; p.push(v); tot += v; }
      if (tot <= 0) return null;
      var bi = 0;
      for (q = 1; q < p.length; q++) if (p[q] > p[bi]) bi = q;
      // share: how much of all the slow movement sits within 1.5 a minute of the strongest rhythm (0 to 1).
      // One steady rhythm gives 0.8 or more; drift with no rhythm gives 0.2 or less.
      var wd = Math.round(1.5 / 60 / (fsB / m)), near = 0;
      for (q = Math.max(0, bi - wd); q <= Math.min(p.length - 1, bi + wd); q++) near += p[q];
      var out = { p: p.map(function (v) { return v / tot; }), rate: (bi + b0) * fsB / m * 60, peak: p[bi] / (tot / p.length), share: near / tot, b0: b0, m: m };
      // drift: how far the rhythm of the first two thirds and of the last two thirds of the scan lie from
      // the rhythm of the whole scan, in breaths a minute. Breathing keeps its pace; a head that drifts does not.
      if (!noParts) {
        var k2 = Math.round(n * 2 / 3), a = spectrum(Array.prototype.slice.call(x, 0, k2), true), b = spectrum(Array.prototype.slice.call(x, n - k2), true);
        out.drift = a && b ? Math.max(Math.abs(a.rate - out.rate), Math.abs(b.rate - out.rate)) : 99;
      }
      return out;
    }
    function decimate(x) {        // 30 a second -> 4 a second, keeping only 5 to 42 cycles a minute
      var y = bandpass(x, FS, 0.12, 0.6, 0.04), out = [], step = FS / fsB;
      for (var q = 0; q * step < y.length; q++) out.push(y[Math.round(q * step)]);
      return out;
    }
    var N = d.lum.length;
    // 1. brightness drift
    var ln = new Float64Array(N), lm = runningMean(d.lum, Math.round(12 * FS));
    for (i = 0; i < N; i++) ln[i] = d.lum[i] / (lm[i] || 1) - 1;
    var s1 = spectrum(decimate(ln));
    if (s1) { s1.name = 'brightness'; sources.push(s1); }
    // 2. beat intervals
    if (d.beats && d.hrv && d.hrv.clean_share >= 0.85) {
      var tb = [], vb = [];
      for (i = 1; i < d.beats.times.length; i++) if (d.beats.clean[i - 1]) { tb.push(d.beats.times[i]); vb.push(d.beats.times[i] - d.beats.times[i - 1]); }
      if (tb.length >= 12) {
        var g = [], x = [];
        for (var tq = tb[0]; tq <= tb[tb.length - 1]; tq += 1 / fsB) g.push(tq);
        var r = resample(tb, vb, g), mr = mean(r);
        for (i = 0; i < r.length; i++) x.push(r[i] - mr);
        var xm = runningMean(x, 10 * fsB);      // slow trend (heart rate settling) removed with a 10 s moving average
        for (i = 0; i < x.length; i++) x[i] -= xm[i];
        var s2 = spectrum(x);
        if (s2) { s2.name = 'beat intervals'; sources.push(s2); }
      }
    }
    // 3. head rise and fall, as a share of the width of the face
    // 4. the face coming a little nearer and moving away again with each breath, seen as a change of its size
    if (d.gy && d.gs) {
      var hy = new Float64Array(N), hs = new Float64Array(N), sm = runningMean(d.gs, Math.round(12 * FS)), meanSize = mean(d.gs) || 1;
      for (i = 0; i < N; i++) { hy[i] = d.gy[i] / meanSize; hs[i] = d.gs[i] / (sm[i] || 1) - 1; }
      var s3 = spectrum(decimate(hy));
      if (s3) { s3.name = 'head rise and fall'; sources.push(s3); }
      var s4 = d.fromCells ? spectrum(decimate(hs)) : null;
      if (s4) { s4.name = 'face size'; sources.push(s4); }
    }
    if (!sources.length) return { ok: false };
    var brief = sources.map(function (s) { return { name: s.name, rate: round1(s.rate), peak: round1(s.peak), share: Math.round(s.share * 100) / 100, drift: round1(s.drift) }; });
    function find(name) { for (var q = 0; q < sources.length; q++) if (sources[q].name === name) return sources[q]; return null; }
    function counts(x) { return !!x && x.share >= MIN_SHARE && x.drift <= MAX_DRIFT && x.rate >= MIN_RATE; }
    var movement = [find('face size'), find('head rise and fall')].filter(counts);
    var others = [find('beat intervals'), find('brightness')].filter(counts);
    var all = movement.concat(others), best = null, a, b;
    for (a = 0; a < all.length; a++) for (b = a + 1; b < all.length; b++) {
      if (a >= movement.length) continue;                      // at least one of the two is a movement sign
      if (Math.abs(all[a].rate - all[b].rate) > AGREE) continue;
      var sc = all[a].share + all[b].share;
      if (!best || sc > best.score) best = { score: sc, rate: (all[a].rate * all[a].share + all[b].rate * all[b].share) / sc, how: all[a].name + ' and ' + all[b].name };
    }
    var head = find('head rise and fall'), rate = null, agreeing = 0, how = '';
    if (best) {
      rate = best.rate; how = best.how;
      all.forEach(function (x) { if (Math.abs(x.rate - rate) <= AGREE) agreeing++; });
    } else if (counts(head) && head.share >= ALONE) { rate = head.rate; agreeing = 1; how = 'head rise and fall alone'; }
    // when no rate is given: the one sign that counts but stands alone, kept for checking later (never shown as a reading)
    var lone = rate == null ? movement.concat(others).sort(function (x, y) { return y.share - x.share; })[0] : null;
    return { ok: rate != null, rate: rate != null ? round1(rate) : null, agreeing_sources: agreeing, how: how,
      unconfirmed: lone ? round1(lone.rate) : null, unconfirmed_from: lone ? lone.name : '', sources: brief };
  }

  return { analyze: analyze, setsFromCells: setsFromCells, version: VERSION, _parts: { findBeats: findBeats, timingNoise: timingNoise, crossStats: crossStats, intervalStats: intervalStats, bandpass: bandpass, FS: FS } };
});
