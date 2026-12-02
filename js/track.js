/*
 * Twin face scan - following the face and reading skin colour
 *
 * A heartbeat changes skin colour by a few hundredths of one percent. A skin box that slides over the
 * face by a fraction of a pixel changes the colour it reads by more than that, so the boxes must stay
 * on exactly the same skin for the whole scan. This file does that:
 *
 *   1. The part of the camera picture around the face is shrunk to a small working picture, 116 x 144
 *      points, in which the eyes are always 40 points apart (reduce).
 *   2. Every frame, the working picture is matched against a remembered picture of the same face, which
 *      gives how far the face has moved, grown or turned since then, to a few hundredths of a point (match).
 *   3. The face is covered with 36 small cells: 2 rows across the forehead and 4 rows from the cheekbones
 *      to the chin, 6 cells wide. Each cell is read at the place the match says it has moved to, so it
 *      keeps reading the same skin (readCells).
 *   4. The window on the camera picture follows the face slowly, so the face stays in the middle of the
 *      working picture without any jump.
 *
 * The cells are not judged here. The engine (engine.js) decides after the scan which cells showed steady
 * skin and how much each one counts.
 *
 * The two movement rules of the page are here as well, so that they can be checked without a camera
 * (tests/test_moving.js): is the face moving (the "Hold still" message), and has it kept its place
 * (the minute starts again when it has not).
 *
 * Works in the browser (window.TwinTrack) and in Node (require), so the same code is tested on videos
 * with known answers. Nothing here touches the camera or the page.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TwinTrack = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PX = 40;                                     // working-picture points per eye distance
  var WIN = { x0: -1.45, x1: 1.45, y0: -1.55, y1: 2.05 };     // window around the eye midpoint, in eye distances
  var CW = Math.round((WIN.x1 - WIN.x0) * PX), CH = Math.round((WIN.y1 - WIN.y0) * PX);     // 116 x 144
  var EX = -WIN.x0 * PX, EY = -WIN.y0 * PX;        // where the eye midpoint sits in the working picture (58, 62)
  var OX = CW / 2, OY = CH / 2;                    // point the grow-and-turn of a match is measured around

  // ---- the cells, in eye distances from the eye midpoint: [left, top, right, bottom]
  var CELL = 0.4, COLS = 6;
  var LAYOUT = (function () {
    var out = [], rows = [-1.25, -0.85, 0.25, 0.65, 1.05, 1.45];      // tops of the 2 forehead rows and the 4 lower rows
    for (var r = 0; r < rows.length; r++) for (var c = 0; c < COLS; c++) {
      var x0 = -1.2 + c * CELL;
      out.push([Math.round(x0 * 100) / 100, rows[r], Math.round((x0 + CELL) * 100) / 100, Math.round((rows[r] + CELL) * 100) / 100]);
    }
    return out;
  })();
  var NC = LAYOUT.length;                          // 36

  // points of the working picture used for matching: every second point, 6 points in from the edge
  var MARGIN = 6, STRIDE = 2, MX = [], MY = [];
  (function () { for (var y = MARGIN; y < CH - MARGIN; y += STRIDE) for (var x = MARGIN; x < CW - MARGIN; x += STRIDE) { MX.push(x); MY.push(y); } })();
  var NM = MX.length;

  /*
   * Is the face moving? (the "Hold still" message)
   *   moving = speed of the point between the eyes, in face widths a second, averaged over about 0.4 s
   *   the message comes on when moving is over 0.25 and goes off again when it is under 0.15
   * Up to version 2.2 the message went by the speed between two single frames (over 0.2). A phone held in
   * the hand shakes by a pixel or two from frame to frame without going anywhere, and that alone reaches 0.2:
   * on a real phone scan of 2026-12-02 that gave a clear reading, single frames were over 0.2 one time in a
   * hundred and the message switched on or off 14 times in the minute. Averaged over 0.4 s the same scan
   * never passed 0.09, while the two scans of that day in which the person really moved reached 0.58 and 0.69.
   */
  var MOVING = { OVER_S: 0.4, ON: 0.25, OFF: 0.15 };
  function movingNext(moving, speed, dt) { return dt > 0 ? moving + (1 - Math.exp(-dt / MOVING.OVER_S)) * (speed - moving) : moving; }    // dt in seconds
  function isMoving(moving, wasMoving) { return wasMoving ? moving >= MOVING.OFF : moving > MOVING.ON; }

  /*
   * Has the face kept its place during the scan? Given a look at the face every tenth of a second (the point
   * between the eyes and the width of the face, in camera pixels), it says when the face has shifted.
   *   place   = where the face has been lately: the average of the first second, which then follows the
   *             face slowly (in about 8 seconds), so the slow drift of a phone held in the hand is not a shift
   *   shifted = the face is more than 10% of its width away from that place, or more than 8% bigger or
   *             smaller (nearer or farther), for half a second. The place stands still while the face is away.
   * Where the limits come from (real scans of 2026-12-02): in the three steady scans, two of which gave a
   * reading, the face never went more than 4% of its width or 2% of its size from the place. In the two scans
   * that gave no reading because the person moved, it went 26% to 28% of its width away within two seconds,
   * 9 and 13 seconds into the minute, and the light on the skin changed by a fifth as it did.
   * Made-up traces: a drift of 40% of the width over the minute, or a sway of 4% each way, is not a shift;
   * a step of 12% within a second is.
   */
  var STEADY = { PLACE: 0.10, SIZE: 0.08, FOR_MS: 500, FIRST_MS: 1000, FOLLOW_S: 8 };
  function steadiness() {
    var place = null, start = null, sum = [0, 0, 0, 0], t0 = null, last = 0, since = 0, most = 0, mostStart = 0;
    return {
      // one look; returns true when the face has shifted
      look: function (tMs, x, y, width) {
        if (!(width > 0)) return false;
        if (t0 == null) t0 = tMs;
        if (!place) {
          sum[0] += x; sum[1] += y; sum[2] += width; sum[3]++;
          if (tMs - t0 >= STEADY.FIRST_MS && sum[3] >= 3) {
            place = { x: sum[0] / sum[3], y: sum[1] / sum[3], w: sum[2] / sum[3] };
            start = { x: place.x, y: place.y, w: place.w };
          }
          last = tMs; return false;
        }
        var away = Math.hypot(x - place.x, y - place.y) / place.w, grown = Math.abs(width / place.w - 1);
        var fromStart = Math.hypot(x - start.x, y - start.y) / start.w;
        if (away > most) most = away;
        if (fromStart > mostStart) mostStart = fromStart;
        if (away > STEADY.PLACE || grown > STEADY.SIZE) { if (!since) since = tMs; }
        else {
          since = 0;
          var a = 1 - Math.exp(-(tMs - last) / 1000 / STEADY.FOLLOW_S);
          place.x += a * (x - place.x); place.y += a * (y - place.y); place.w += a * (width - place.w);
        }
        last = tMs;
        return !!since && tMs - since >= STEADY.FOR_MS;
      },
      // for the scan record: the farthest the face went from its place, and from where it started (shares of its width)
      farthest: function () { return place ? { from_place: Math.round(most * 1000) / 1000, from_start: Math.round(mostStart * 1000) / 1000 } : null; }
    };
  }

  /*
   * Shrink part of a camera picture to the working picture, counting every camera pixel for exactly the
   * share of it that falls in each working point (so no pixel is skipped and none counts twice).
   *   src: red, green, blue, alpha bytes, sw x sh
   *   (ox, oy): where the top-left corner of the window lies in src, in src pixels (may be fractional)
   *   k: src pixels per working point
   * Fills out.R, out.G, out.B (116 x 144 each). Pixels outside src repeat the nearest edge pixel.
   */
  function reduce(src, sw, sh, ox, oy, k, out) {
    var tmp = reduce._tmp && reduce._tmp.length >= sh * CW * 3 ? reduce._tmp : (reduce._tmp = new Float32Array(sh * CW * 3));
    var xa = reduce._xa || (reduce._xa = new Int32Array(CW)), xb = reduce._xb || (reduce._xb = new Int32Array(CW));
    var wa = reduce._wa || (reduce._wa = new Float32Array(CW)), wb = reduce._wb || (reduce._wb = new Float32Array(CW));
    var i, x, y, c, lo, hi, a, b;
    // columns: working point i covers src x from lo to hi
    for (i = 0; i < CW; i++) {
      lo = ox + i * k; hi = lo + k;
      a = Math.floor(lo); b = Math.ceil(hi) - 1;                 // first and last src column touched
      xa[i] = a; xb[i] = b;
      wa[i] = a + 1 - lo;                                         // share of the first column inside
      wb[i] = hi - b;                                             // share of the last column inside
      if (a === b) { wa[i] = hi - lo; wb[i] = 0; }
    }
    var y0 = Math.max(0, Math.floor(oy)), y1 = Math.min(sh - 1, Math.ceil(oy + CH * k) - 1);
    for (y = y0; y <= y1; y++) {
      var row = y * sw * 4, trow = y * CW * 3;
      for (i = 0; i < CW; i++) {
        a = xa[i]; b = xb[i];
        var sr = 0, sg = 0, sb = 0, p, xc;
        xc = a < 0 ? 0 : (a >= sw ? sw - 1 : a); p = row + xc * 4;
        sr = wa[i] * src[p]; sg = wa[i] * src[p + 1]; sb = wa[i] * src[p + 2];
        for (x = a + 1; x < b; x++) { xc = x < 0 ? 0 : (x >= sw ? sw - 1 : x); p = row + xc * 4; sr += src[p]; sg += src[p + 1]; sb += src[p + 2]; }
        if (b > a) { xc = b < 0 ? 0 : (b >= sw ? sw - 1 : b); p = row + xc * 4; sr += wb[i] * src[p]; sg += wb[i] * src[p + 1]; sb += wb[i] * src[p + 2]; }
        tmp[trow + i * 3] = sr; tmp[trow + i * 3 + 1] = sg; tmp[trow + i * 3 + 2] = sb;
      }
    }
    var inv = 1 / (k * k), R = out.R, G = out.G, B = out.B;
    for (var j = 0; j < CH; j++) {
      lo = oy + j * k; hi = lo + k;
      a = Math.floor(lo); b = Math.ceil(hi) - 1;
      var wA = a + 1 - lo, wB = hi - b;
      if (a === b) { wA = hi - lo; wB = 0; }
      var o = j * CW;
      for (i = 0; i < CW; i++) { R[o + i] = 0; G[o + i] = 0; B[o + i] = 0; }
      for (y = a; y <= b; y++) {
        var w = y === a ? wA : (y === b ? wB : 1);
        if (w <= 0) continue;
        var yc = y < y0 ? y0 : (y > y1 ? y1 : y), t = yc * CW * 3;
        for (i = 0; i < CW; i++) { R[o + i] += w * tmp[t + i * 3]; G[o + i] += w * tmp[t + i * 3 + 1]; B[o + i] += w * tmp[t + i * 3 + 2]; }
      }
      for (i = 0; i < CW; i++) { R[o + i] *= inv; G[o + i] *= inv; B[o + i] *= inv; }
    }
  }

  // brightness at a fractional place of a 116 x 144 picture (between the four nearest points)
  function at(L, x, y) {
    if (x < 0) x = 0; else if (x > CW - 1.001) x = CW - 1.001;
    if (y < 0) y = 0; else if (y > CH - 1.001) y = CH - 1.001;
    var xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, o = yi * CW + xi;
    return (L[o] * (1 - fx) + L[o + 1] * fx) * (1 - fy) + (L[o + CW] * (1 - fx) + L[o + CW + 1] * fx) * fy;
  }

  // solve a 4 x 4 set of equations A x = b (A is changed); returns null when it cannot be solved
  function solve4(A, b) {
    var n = 4, i, j, k2;
    for (i = 0; i < n; i++) {
      var piv = i;
      for (j = i + 1; j < n; j++) if (Math.abs(A[j * n + i]) > Math.abs(A[piv * n + i])) piv = j;
      if (Math.abs(A[piv * n + i]) < 1e-12) return null;
      if (piv !== i) { for (k2 = 0; k2 < n; k2++) { var tA = A[i * n + k2]; A[i * n + k2] = A[piv * n + k2]; A[piv * n + k2] = tA; } var tb = b[i]; b[i] = b[piv]; b[piv] = tb; }
      for (j = i + 1; j < n; j++) {
        var f = A[j * n + i] / A[i * n + i];
        for (k2 = i; k2 < n; k2++) A[j * n + k2] -= f * A[i * n + k2];
        b[j] -= f * b[i];
      }
    }
    var xs = [0, 0, 0, 0];
    for (i = n - 1; i >= 0; i--) { var s = b[i]; for (j = i + 1; j < n; j++) s -= A[i * n + j] * xs[j]; xs[i] = s / A[i * n + i]; }
    return xs;
  }

  /*
   * One tracker follows one face through one scan.
   *   var tr = TwinTrack.create();
   *   tr.aim({ ex, ey, d })              where the face finder says the eye midpoint and eye distance are (camera pixels)
   *   var w = tr.window();               part of the camera picture to read now: { x, y, w, h, k } (k = pixels per working point)
   *   tr.frame(t, src, sw, sh, ox, oy, k, frameW, frameH, bg)   one camera frame (see reduce for src, ox, oy, k)
   *   tr.begin() ... tr.end()            start and stop keeping the cell colours; end() returns the record
   */
  function create() {
    var img = { R: new Float32Array(CW * CH), G: new Float32Array(CW * CH), B: new Float32Array(CW * CH) };
    var L = new Float32Array(CW * CH);                       // brightness of the working picture
    var T = null;                                            // the remembered picture (brightness)
    var SD = new Float32Array(NM * 4), TV = new Float32Array(NM), IW = new Float32Array(NM);
    var tMean = 0, tStd = 1, cut = 1e9;
    // the match: a point q of the remembered picture is now at  M * (q - O) + S + O  (M = grow and turn, S = shift)
    var mr = 1, mi = 0, sx = 0, sy = 0;
    var win = null, aimed = null;                            // window: eye midpoint and eye distance in camera pixels
    var II = [new Float64Array((CW + 1) * (CH + 1)), new Float64Array((CW + 1) * (CH + 1)), new Float64Array((CW + 1) * (CH + 1))];
    var frames = 0, sinceRemember = 0, lastT = null, bad = 0;
    var recording = false, rec = null;
    var live = { ok: false, x: 0, y: 0, d: 0, shift: 0, speed: 0, moving: 0, fit: 0, colour: [0, 0, 0], brightness: 0 };
    var cellNow = new Float32Array(NC * 3), cellOk = new Uint8Array(NC);

    function aim(g) { aimed = g ? { ex: g.ex, ey: g.ey, d: g.d } : null; if (!win && aimed) { win = { ex: aimed.ex, ey: aimed.ey, d: aimed.d }; T = null; } }
    function reset() { win = null; T = null; mr = 1; mi = 0; sx = 0; sy = 0; frames = 0; bad = 0; lastT = null; live.ok = false; }
    function window_() {
      if (!win) return null;
      var k = win.d / PX;
      return { x: win.ex - EX * k, y: win.ey - EY * k, w: CW * k, h: CH * k, k: k };
    }

    function remember(blend) {
      // the current picture, moved back onto the remembered one and matched in brightness, is mixed in
      var q, x, y, gain = tStd > 1e-6 && live.iStd > 1e-6 ? tStd / live.iStd : 1;
      if (!T) { T = new Float32Array(L); }
      else {
        for (y = 0; y < CH; y++) for (x = 0; x < CW; x++) {
          var dx = x - OX, dy = y - OY, v = at(L, mr * dx - mi * dy + sx + OX, mi * dx + mr * dy + sy + OY);
          q = y * CW + x; T[q] += blend * ((v - live.iMean) * gain + tMean - T[q]);
        }
      }
      var s = 0, s2 = 0, m;
      for (m = 0; m < NM; m++) {
        x = MX[m]; y = MY[m]; q = y * CW + x;
        var gx = (T[q + 1] - T[q - 1]) / 2, gy = (T[q + CW] - T[q - CW]) / 2, rx = x - OX, ry = y - OY;
        SD[m * 4] = gx; SD[m * 4 + 1] = gy; SD[m * 4 + 2] = gx * rx + gy * ry; SD[m * 4 + 3] = -gx * ry + gy * rx;
        TV[m] = T[q]; s += T[q]; s2 += T[q] * T[q];
      }
      tMean = s / NM; tStd = Math.sqrt(Math.max(s2 / NM - tMean * tMean, 1e-9));
      sinceRemember = 0;
    }

    // find how the face has moved since the remembered picture (three rounds, each starting from the last answer)
    function match() {
      var m, it, e, rms = 0;
      for (it = 0; it < 3; it++) {
        var s = 0, s2 = 0;
        for (m = 0; m < NM; m++) {
          var dx = MX[m] - OX, dy = MY[m] - OY;
          var v = at(L, mr * dx - mi * dy + sx + OX, mi * dx + mr * dy + sy + OY);
          IW[m] = v; s += v; s2 += v * v;
        }
        var iMean = s / NM, iStd = Math.sqrt(Math.max(s2 / NM - iMean * iMean, 1e-9)), gain = tStd / iStd;
        live.iMean = iMean; live.iStd = iStd;
        var A = new Float64Array(16), b = [0, 0, 0, 0], se = 0, sw = 0;
        for (m = 0; m < NM; m++) {
          e = (IW[m] - iMean) * gain - (TV[m] - tMean);
          var ae = e < 0 ? -e : e, w = ae <= cut ? 1 : cut / ae;       // points that do not fit (a blink, a moving mouth) count less
          se += w * e * e; sw += w;
          var o = m * 4, g0 = SD[o], g1 = SD[o + 1], g2 = SD[o + 2], g3 = SD[o + 3];
          b[0] += w * g0 * e; b[1] += w * g1 * e; b[2] += w * g2 * e; b[3] += w * g3 * e;
          A[0] += w * g0 * g0; A[1] += w * g0 * g1; A[2] += w * g0 * g2; A[3] += w * g0 * g3;
          A[5] += w * g1 * g1; A[6] += w * g1 * g2; A[7] += w * g1 * g3;
          A[10] += w * g2 * g2; A[11] += w * g2 * g3; A[15] += w * g3 * g3;
        }
        A[4] = A[1]; A[8] = A[2]; A[9] = A[6]; A[12] = A[3]; A[13] = A[7]; A[14] = A[11];
        rms = Math.sqrt(se / Math.max(sw, 1));
        var d = solve4(A, b);
        if (!d) break;
        // new match = old match after undoing the small step d = (shift x, shift y, grow, turn)
        var dr = 1 + d[2], di = d[3], den = dr * dr + di * di;
        var nr = (mr * dr + mi * di) / den, ni = (mi * dr - mr * di) / den;
        sx -= nr * d[0] - ni * d[1]; sy -= ni * d[0] + nr * d[1];
        mr = nr; mi = ni;
        if (Math.abs(d[0]) + Math.abs(d[1]) < 0.002 && Math.abs(d[2]) + Math.abs(d[3]) < 0.00005) break;
      }
      cut = Math.max(2.5 * rms, 0.5);
      return rms / tStd;                                      // how badly the picture fits, as a share of the picture's own contrast
    }

    // sums of each colour over the working picture, so the average over any box takes four look-ups
    function buildSums() {
      var planes = [img.R, img.G, img.B], W1 = CW + 1;
      for (var c = 0; c < 3; c++) {
        var P = planes[c], S = II[c];
        for (var y = 0; y < CH; y++) {
          var rowSum = 0, o = (y + 1) * W1, up = y * W1, p = y * CW;
          for (var x = 0; x < CW; x++) { rowSum += P[p + x]; S[o + x + 1] = S[up + x + 1] + rowSum; }
        }
      }
    }
    function sumAt(S, x, y) {           // sum of everything left of x and above y, for fractional x and y
      var W1 = CW + 1, xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, o = yi * W1 + xi;
      if (xi >= CW) { xi = CW - 1; fx = 1; o = yi * W1 + xi; }
      if (yi >= CH) { yi = CH - 1; fy = 1; o = yi * W1 + xi; }
      return (S[o] * (1 - fx) + S[o + 1] * fx) * (1 - fy) + (S[o + W1] * (1 - fx) + S[o + W1 + 1] * fx) * fy;
    }
    function readCells(frameW, frameH) {
      var scale = Math.sqrt(mr * mr + mi * mi), k = win.d / PX, wx0 = win.ex - EX * k, wy0 = win.ey - EY * k;
      var sr = 0, sg = 0, sb = 0, sn = 0;
      for (var c = 0; c < NC; c++) {
        var q = LAYOUT[c];
        var cx = EX + (q[0] + q[2]) / 2 * PX - OX, cy = EY + (q[1] + q[3]) / 2 * PX - OY;
        var px = mr * cx - mi * cy + sx + OX, py = mi * cx + mr * cy + sy + OY;
        var hw = (q[2] - q[0]) * PX / 2 * scale, hh = (q[3] - q[1]) * PX / 2 * scale;
        var x0 = px - hw, x1 = px + hw, y0 = py - hh, y1 = py + hh;
        // usable only when the whole cell is inside the working picture and inside the camera picture
        var inside = x0 >= 0 && y0 >= 0 && x1 <= CW && y1 <= CH &&
          wx0 + x0 * k >= 0 && wy0 + y0 * k >= 0 && wx0 + x1 * k <= frameW && wy0 + y1 * k <= frameH;
        cellOk[c] = inside ? 1 : 0;
        if (!inside) { cellNow[c * 3] = 0; cellNow[c * 3 + 1] = 0; cellNow[c * 3 + 2] = 0; continue; }
        var area = (x1 - x0) * (y1 - y0);
        for (var ch = 0; ch < 3; ch++) {
          var S = II[ch];
          cellNow[c * 3 + ch] = (sumAt(S, x1, y1) - sumAt(S, x0, y1) - sumAt(S, x1, y0) + sumAt(S, x0, y0)) / area;
        }
        if (c >= 2 * COLS && c < 4 * COLS) { sr += cellNow[c * 3]; sg += cellNow[c * 3 + 1]; sb += cellNow[c * 3 + 2]; sn++; }
      }
      if (sn) { live.colour = [sr / sn, sg / sn, sb / sn]; live.brightness = 0.299 * sr / sn + 0.587 * sg / sn + 0.114 * sb / sn; }
    }

    // After the window is moved or resized, the same match is written for the new window.
    function follow(dt) {
      var k = win.d / PX, wx0 = win.ex - EX * k, wy0 = win.ey - EY * k;
      // where the eye point of the remembered picture is now, in camera pixels, and how big the face is
      var cx = EX - OX, cy = EY - OY, qx = mr * cx - mi * cy + sx + OX, qy = mi * cx + mr * cy + sy + OY;
      var scale = Math.sqrt(mr * mr + mi * mi);
      var fx = wx0 + qx * k, fy = wy0 + qy * k, fd = win.d * scale;
      var a = 1 - Math.exp(-dt / 1.5), a2 = 1 - Math.exp(-dt / 3.0);            // position follows in 1.5 s, size in 3 s
      var nex = win.ex + a * (fx - win.ex), ney = win.ey + a * (fy - win.ey), nd = win.d * Math.pow(fd / win.d, a2);
      var nk = nd / PX, nwx0 = nex - EX * nk, nwy0 = ney - EY * nk;
      var s = k / nk, dxw = (wx0 - nwx0) / nk, dyw = (wy0 - nwy0) / nk;
      // new shift = s * old shift + s * O + (window move) - O ; grow-and-turn is multiplied by s
      sx = s * sx + s * OX + dxw - OX; sy = s * sy + s * OY + dyw - OY; mr *= s; mi *= s;
      // the remembered picture stays as it is: only the description of where it sits has changed
      live.speed = dt > 0 ? Math.hypot(fx - live.x, fy - live.y) / (fd * 2.3) / dt : 0;       // face widths a second, between this frame and the last
      // the same averaged over about 0.4 s: what the page goes by for its "Hold still" message (see MOVING)
      live.moving = movingNext(live.moving, live.speed, dt);
      live.x = fx; live.y = fy; live.d = fd;
      win.ex = nex; win.ey = ney; win.d = nd;
    }

    /*
     * One camera frame. Returns live facts: { ok, x, y, d (eye midpoint and eye distance, camera pixels), fit, speed, ... }.
     * bg = [r, g, b] average colour of the background for this frame, or null when it was not read.
     */
    function frame(t, src, sw, sh, ox, oy, k, frameW, frameH, bg) {
      if (!win) return live;
      reduce(src, sw, sh, ox, oy, k, img);
      for (var q = 0; q < CW * CH; q++) L[q] = 0.299 * img.R[q] + 0.587 * img.G[q] + 0.114 * img.B[q];
      var fit = 0, fresh = false;
      if (!T) { mr = 1; mi = 0; sx = 0; sy = 0; live.iMean = 0; live.iStd = 1; remember(1); cut = 1e9; fresh = true; live.x = win.ex; live.y = win.ey; live.d = win.d; live.moving = 0; }
      else fit = match();
      var scale = Math.sqrt(mr * mr + mi * mi), shift = Math.hypot(sx, sy);
      // the face is lost when the picture no longer fits, or the answer is far outside what a held face can do
      var lost = fit > 0.75 || shift > 16 || scale < 0.8 || scale > 1.25;
      bad = lost ? bad + 1 : 0;
      live.fit = fit; live.shift = shift; live.ok = !lost;
      buildSums(); readCells(frameW, frameH);
      var dt = lastT == null ? 0 : Math.max(0, (t - lastT) / 1000); lastT = t;
      if (recording) {
        var n = rec.n;
        if (n < rec.cap) {
          rec.t[n] = t; rec.cells.set(cellNow, n * NC * 3); rec.cellOk.set(cellOk, n * NC);
          rec.ok[n] = lost ? 0 : 1;
          rec.pos[n * 3] = live.x; rec.pos[n * 3 + 1] = live.y; rec.pos[n * 3 + 2] = live.d * 2.3;
          rec.fit[n] = fit;
          if (bg) { rec.bg[n * 3] = bg[0]; rec.bg[n * 3 + 1] = bg[1]; rec.bg[n * 3 + 2] = bg[2]; rec.bgSeen[n] = 1; }
          rec.n = n + 1;
        }
      }
      if (bad >= 8) {
        // lost for a quarter of a second: start again from where the face finder says the face is
        if (aimed) { win = { ex: aimed.ex, ey: aimed.ey, d: aimed.d }; }
        T = null; bad = 0; if (recording) rec.restarts++;
        return live;
      }
      if (!lost) {
        if (!fresh) follow(dt);
        sinceRemember++;
        if (sinceRemember >= 15) remember(0.1);                 // the remembered picture follows slow changes of light and expression
      }
      frames++;
      return live;
    }

    function begin(seconds) {
      var cap = Math.ceil(((seconds || 60) + 15) * 62);         // room for 60 frames a second
      rec = { n: 0, cap: cap, t: new Float64Array(cap), cells: new Float32Array(cap * NC * 3), cellOk: new Uint8Array(cap * NC), ok: new Uint8Array(cap),
              pos: new Float32Array(cap * 3), fit: new Float32Array(cap), bg: new Float32Array(cap * 3), bgSeen: new Uint8Array(cap), restarts: 0 };
      recording = true;
    }
    function end() {
      recording = false;
      var r = rec; rec = null;
      if (!r) return null;
      return { frames: r.n, t: r.t.subarray(0, r.n), cells: r.cells.subarray(0, r.n * NC * 3), cellOk: r.cellOk.subarray(0, r.n * NC), ok: r.ok.subarray(0, r.n),
               pos: r.pos.subarray(0, r.n * 3), fit: r.fit.subarray(0, r.n), bg: r.bg.subarray(0, r.n * 3), bgSeen: r.bgSeen.subarray(0, r.n),
               restarts: r.restarts, cell_count: NC, layout: LAYOUT };
    }

    return { aim: aim, reset: reset, window: window_, frame: frame, begin: begin, end: end,
             live: function () { return live; }, hasFace: function () { return !!win; }, picture: function () { return img; },
             count: function () { return rec ? rec.n : 0; } };
  }

  return { create: create, reduce: reduce, CW: CW, CH: CH, PX: PX, LAYOUT: LAYOUT, CELLS: NC, COLS: COLS, EX: EX, EY: EY, WIN: WIN,
           MOVING: MOVING, movingNext: movingNext, isMoving: isMoving, STEADY: STEADY, steadiness: steadiness };
});
