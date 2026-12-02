/*
 * Twin face scan - camera
 *
 * Opens the front camera and, for every camera frame, records
 *   - the real time of the frame (from the camera, never an assumed frame rate)
 *   - the average colour of 36 small cells of facial skin that stay on the same skin (see track.js)
 *   - the average colour of the background (top corners of the picture)
 *   - where the face is and how big it is
 * The video itself is never stored or sent anywhere: only these averages leave this file.
 *
 * Why it is built this way (learned from the first real scans on 2026-12-02):
 *   - Reading the camera picture is the slow step on real devices, so the picture is read once per frame:
 *     one window around the face, drawn at 232 x 288 and read back. Reading five separate boxes and finding
 *     the face on every frame kept only 20 to 23 of the camera's 30 frames a second.
 *   - The face finder is only asked a few times a second, and only says roughly where the face is. Keeping
 *     the cells on the same skin, to a small part of a pixel, is done by track.js on every frame.
 *   - The background is read from the same frame as the face, with the same read-back: a strip along the top
 *     of the camera picture is drawn under the face window. The engine uses the background to take changes of
 *     room light and camera exposure out of the skin colour, and that works far better when both belong to
 *     the same frame than when the background is read a few times a second. Only on a slow device is it read
 *     less often (see bgEvery).
 *   - How long each step takes on the device is measured and saved with the scan (read_ms, track_ms,
 *     frames missed), so a slow device shows up in the sheet.
 */
window.TwinCamera = (function () {
  'use strict';

  var Track = window.TwinTrack;
  var video = null, stream = null, track = null;
  var detector = null, detectorPromise = null, tracking = 'loading';   // 'loading' | 'detector' | 'guide'
  var running = false, recording = false;
  var tr = null;                                   // the tracker for this camera session
  var geo = null, lastSeen = -1e9, lastDetectAt = -1e9, detectCost = 15, detectFails = 0, lastScore = 0, tilt = 0;
  var lastFrameAt = 0, frameCount = 0, fpsLive = 0;
  var onStatus = null, lastStatusAt = 0;
  var movingNow = false, lastHint = '';            // for the messages while lining up and scanning (see status)
  var bgNow = [0, 0, 0];
  var bgEvery = 1, bgCost = 0;   // the background is read every frame; every 2nd or 6th when a frame with it takes too long
  var forceGuide = false;      // set when the person chooses to scan with the on-screen guide alone
  var clocks = null, seenFlags = null, cost = null;

  // The window around the face is drawn here at twice the size track.js works at. Under it goes a strip
  // along the top of the camera picture (from 2% to 12% of its height, full width); the two ends of that
  // strip are the background corners. One read-back fetches both.
  var TW = Track.CW * 2, TH = Track.CH * 2, BGH = 18, BG_TOP = 0.02, BG_TALL = 0.10;
  var BG_X0 = Math.round(0.02 * TW), BG_X1 = Math.round(0.16 * TW);     // a corner: from 2% to 16% of the width, at each end
  var canvas = document.createElement('canvas');
  canvas.width = TW; canvas.height = TH + BGH;
  var ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  try { ctx.imageSmoothingQuality = 'high'; } catch (e) { /* older browsers */ }

  function abs(path) { return new URL(path, document.baseURI).href; }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ---------------------------------------------------------------- face detector (MediaPipe, BlazeFace short range)
  function preload() {
    if (detectorPromise) return detectorPromise;
    detectorPromise = (async function () {
      try {
        var vision = await import(abs('vendor/mediapipe/vision_bundle.mjs'));
        var fileset = await vision.FilesetResolver.forVisionTasks(abs('vendor/mediapipe/wasm'));
        var make = function (delegate) {
          return vision.FaceDetector.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: abs('models/blaze_face_short_range.tflite'), delegate: delegate },
            runningMode: 'VIDEO', minDetectionConfidence: 0.5
          });
        };
        var made;
        try { made = await make('GPU'); } catch (e1) { made = await make('CPU'); }
        if (forceGuide) { tracking = 'guide'; } else { detector = made; tracking = 'detector'; }
      } catch (e) {
        detector = null; tracking = 'guide';      // the scan still works with the on-screen guide alone
      }
      return tracking;
    })();
    return detectorPromise;
  }

  // ---------------------------------------------------------------- camera
  async function start(videoEl) {
    video = videoEl;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      var err = new Error('no_camera_api'); err.name = 'NoCameraApi'; throw err;
    }
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30, max: 30 } }
    });
    track = stream.getVideoTracks()[0];
    video.srcObject = stream;
    video.setAttribute('playsinline', ''); video.muted = true;
    await video.play();
    running = true; geo = null; lastSeen = -1e9; lastDetectAt = -1e9; frameCount = 0; fpsLive = 0; lastFrameAt = 0;
    movingNow = false; lastHint = ''; held = null; holdGivenUp = false;
    tr = Track.create();
    schedule();
    return info();
  }

  function info() {
    var s = track && track.getSettings ? track.getSettings() : {};
    return {
      label: track ? (track.label || '') : '',
      width: video ? video.videoWidth : 0, height: video ? video.videoHeight : 0,
      fps_reported: s.frameRate ? Math.round(s.frameRate * 10) / 10 : null,
      facing: s.facingMode || ''
    };
  }

  // How the camera is set while scanning (exposure, white balance), where the browser tells. Saved with the
  // scan so that a noisy scan can be traced to a camera working in low light. Nothing is changed here.
  function cameraSettings() {
    var out = {};
    try {
      var s = track && track.getSettings ? track.getSettings() : {}, c = track && track.getCapabilities ? track.getCapabilities() : {};
      ['exposureMode', 'exposureTime', 'exposureCompensation', 'iso', 'whiteBalanceMode', 'colorTemperature', 'brightness', 'contrast', 'saturation', 'sharpness', 'focusMode', 'resizeMode'].forEach(function (k) {
        if (s[k] != null && typeof s[k] !== 'object') out[k] = typeof s[k] === 'number' ? Math.round(s[k] * 100) / 100 : String(s[k]).slice(0, 24);
      });
      if (c.exposureMode && c.exposureMode.join) out.exposure_modes = c.exposureMode.join(' ').slice(0, 60);
      if (c.whiteBalanceMode && c.whiteBalanceMode.join) out.white_balance_modes = c.whiteBalanceMode.join(' ').slice(0, 60);
      if (c.frameRate && c.frameRate.max != null) out.frame_rate_max = Math.round(c.frameRate.max);
      if (c.width && c.width.max != null && c.height && c.height.max != null) out.largest_picture = c.width.max + 'x' + c.height.max;
    } catch (e) { /* not every browser tells */ }
    return out;
  }

  // ---------------------------------------------------------------- holding the camera steady for the scan
  // A camera that keeps adjusting its exposure and white balance changes the colour of the whole picture a
  // little all the time, and the pulse is a colour change of a few hundredths of one percent. Where the
  // browser allows it (Chrome on Android phones; not iPhones, not most laptops), exposure and white balance
  // are held where they are from the 3-2-1 countdown to the end of the scan. Focus is left alone: a front
  // camera told to stop focusing can end up blurred.
  // Some cameras jump when told to hold. So the brightness of the face is noted before, and looked at again
  // when the recording starts three seconds later; if it has changed by more than a fifth, the camera is
  // let go again (checkHold). What was asked and what happened is saved with the scan (camera_hold).
  // If the page has to go back to lining up after a hold (the picture changed so much that the face was no
  // longer in place), the hold is not asked for again while this camera is open. Otherwise countdown and
  // lining up can follow each other without end: hold, picture changes, lining up, let go, countdown, hold ...
  var held = null, holdGivenUp = false;
  function hold() {
    if (holdGivenUp || (held && (held.kept || held.asking))) return;
    var mine = held = { asked: [], kept: false, asking: false, letGo: false, note: '', before: 0 };
    try {
      var caps = track && track.getCapabilities ? track.getCapabilities() : {}, adv = {};
      if (caps.exposureMode && caps.exposureMode.indexOf && caps.exposureMode.indexOf('manual') >= 0) { adv.exposureMode = 'manual'; mine.asked.push('exposure'); }
      if (caps.whiteBalanceMode && caps.whiteBalanceMode.indexOf && caps.whiteBalanceMode.indexOf('manual') >= 0) { adv.whiteBalanceMode = 'manual'; mine.asked.push('white balance'); }
      if (!mine.asked.length) { mine.note = 'the camera does not offer it'; return; }
      mine.before = tr && tr.hasFace() ? (tr.live().brightness || 0) : 0;
      mine.asking = true;
      track.applyConstraints({ advanced: [adv] }).then(function () {
        mine.asking = false;
        if (mine.letGo) free(mine);           // let go while the camera was still switching over: switch it back
        else mine.kept = true;
      }, function () { mine.asking = false; mine.note = 'the camera refused'; });
    } catch (e) { mine.asking = false; mine.note = 'not possible on this browser'; }
  }
  // back to the camera adjusting by itself
  function free(h) {
    try {
      var adv = {};
      if (h.asked.indexOf('exposure') >= 0) adv.exposureMode = 'continuous';
      if (h.asked.indexOf('white balance') >= 0) adv.whiteBalanceMode = 'continuous';
      track.applyConstraints({ advanced: [adv] }).catch(function () { /* the camera is closed soon anyway */ });
    } catch (e) { /* ignore */ }
  }
  function release(why) {
    if (!held) return;
    if (/lining up again/.test(why || '') && held.asked.length) holdGivenUp = true;
    if (held.asking) { held.letGo = true; held.note = why || 'let go'; return; }
    if (!held.kept) return;
    held.kept = false; held.note = why || 'let go';
    free(held);
  }
  function checkHold() {
    if (!held || !held.kept) return;
    var now = tr && tr.hasFace() ? (tr.live().brightness || 0) : 0;
    if (held.before > 0 && now > 0 && Math.abs(now / held.before - 1) > 0.2) release('let go: the picture changed brightness by ' + Math.round(100 * Math.abs(now / held.before - 1)) + '% after the hold');
  }

  function stop() {
    running = false; recording = false; held = null;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null; track = null;
    if (video) { try { video.pause(); } catch (e) { /* ignore */ } video.srcObject = null; }
  }

  // ---------------------------------------------------------------- frame loop
  var useRvfc = false;
  function schedule() {
    if (!running) return;
    useRvfc = !!(video && video.requestVideoFrameCallback);
    if (useRvfc) video.requestVideoFrameCallback(onFrame);
    else requestAnimationFrame(onTick);
  }
  var lastVideoTime = -1;
  function onTick(now) {                    // browsers without per-frame callbacks: act when the picture changes
    if (!running) return;
    if (video.currentTime !== lastVideoTime) { lastVideoTime = video.currentTime; handle(now, null); }
    requestAnimationFrame(onTick);
  }
  function onFrame(now, meta) {
    if (!running) return;
    try { handle(now, meta); } catch (e) { /* one bad frame must not stop the scan */ }
    video.requestVideoFrameCallback(onFrame);
  }

  function handle(now, meta) {
    var W = video.videoWidth, H = video.videoHeight;
    if (!W || !H) return;
    var tNow = performance.now();
    frameCount++;
    if (lastFrameAt) { var inst = 1000 / Math.max(1, tNow - lastFrameAt); fpsLive = fpsLive ? 0.9 * fpsLive + 0.1 * inst : inst; }
    lastFrameAt = tNow;

    // with no face finder, the face is taken to be where the on-screen oval is
    if (tracking === 'guide' && !tr.hasFace()) tr.aim(guideGeometry(W, H));

    // What else this frame has time for: finding the face or the background (every frame on most devices),
    // never both, so no frame has two slow steps. Finding the face takes 10 to 15 ms on most devices and far
    // longer on a few, so while the person is lining up it is done at most every 0.3 s and never for more
    // than a tenth of the time. The tracker does not wait for it: it only needs the face finder to start
    // and as a check. During the scan the check is made every 2 s only (see detectGap).
    var slot = frameCount % 6, detectEvery = detectGap();
    var detectNow = !!detector && tNow - lastDetectAt >= detectEvery && (slot === 0 || tNow - lastDetectAt >= detectEvery + 250);
    var bgWanted = !detectNow && (frameCount + 3) % bgEvery === 0;

    // 1. the picture first, so the colours belong to exactly this frame
    var w = tr.window(), c0 = performance.now(), c1 = c0, c2 = c0;
    if (w) {
      var data = null, bg = null;
      try {
        ctx.clearRect(0, 0, TW, TH);
        // only the part of the window that lies inside the camera picture is drawn, at the place it belongs
        // (browsers differ in what they do with a window that sticks out, so it is cut here)
        var ax = Math.max(0, w.x), ay = Math.max(0, w.y), bx = Math.min(W, w.x + w.w), by = Math.min(H, w.y + w.h);
        if (bx - ax >= 2 && by - ay >= 2) {
          var zx = TW / w.w, zy = TH / w.h;
          ctx.drawImage(video, ax, ay, bx - ax, by - ay, (ax - w.x) * zx, (ay - w.y) * zy, (bx - ax) * zx, (by - ay) * zy);
        }
        if (bgWanted) ctx.drawImage(video, 0, H * BG_TOP, W, H * BG_TALL, 0, TH, TW, BGH);
        data = ctx.getImageData(0, 0, TW, bgWanted ? TH + BGH : TH).data;
      } catch (e) { data = null; }
      c1 = performance.now();
      if (data) {
        if (bgWanted) { bg = corners(data, TH); bgNow = bg; }
        var n0 = recording ? tr.count() : -1;
        tr.frame(tNow, data, TW, TH, 0, 0, 2, W, H, bg);
        if (recording && tr.count() > n0 && n0 < clocks.cap) {
          clocks.tc[n0] = meta && meta.captureTime != null ? meta.captureTime : NaN;      // when the camera captured it
          clocks.tm[n0] = meta && meta.mediaTime != null ? meta.mediaTime * 1000 : NaN;    // the stream's own clock
          clocks.tn[n0] = now;                                                           // when the browser showed it
          clocks.pf[n0] = meta && meta.presentedFrames != null ? meta.presentedFrames : -1;
          seenFlags[n0] = tracking === 'guide' || tNow - lastSeen < seenFor() ? 1 : 0;
        }
      }
      c2 = performance.now();
      if (recording) { cost.read += c1 - c0; cost.track += c2 - c1; cost.n++; if (bg) cost.bg++; if (c2 - c0 > cost.worst) cost.worst = c2 - c0; }
      if (bgWanted) {
        // a frame with the background should take well under the 33 ms between camera frames; where it does
        // not, the background is read every 2nd or every 6th frame, so no camera frame is lost over it
        bgCost = bgCost ? 0.9 * bgCost + 0.1 * (c2 - c0) : c2 - c0;
        bgEvery = bgCost <= 20 ? 1 : (bgCost <= 26 ? 2 : 6);
      }
    } else if (!detectNow && slot === 3) {
      // no face yet: the background alone, five times a second, for the light check
      try {
        ctx.drawImage(video, 0, H * BG_TOP, W, H * BG_TALL, 0, TH, TW, BGH);
        bgNow = corners(ctx.getImageData(0, TH, TW, BGH).data, 0);
      } catch (e2) { /* keep the last one */ }
    }

    // 2. a few times a second: find the face
    if (detectNow) detect(tNow, W, H);

    // 3. tell the page how things look, ten times a second
    if (onStatus && tNow - lastStatusAt >= 100) { lastStatusAt = tNow; onStatus(status(W, H, tNow)); }
  }

  // Average colour of the two ends of the background strip (the top corners of the camera picture).
  // data: pixels read from the canvas; y0: the row where the strip starts in data.
  function corners(data, y0) {
    var r = 0, g = 0, b = 0, n = 0, x, y, p;
    for (y = y0 + 1; y < y0 + BGH - 1; y++) {
      for (x = BG_X0; x < BG_X1; x++) { p = (y * TW + x) * 4; r += data[p]; g += data[p + 1]; b += data[p + 2]; n++; }
      for (x = TW - BG_X1; x < TW - BG_X0; x++) { p = (y * TW + x) * 4; r += data[p]; g += data[p + 1]; b += data[p + 2]; n++; }
    }
    return [r / n, g / n, b / n];
  }

  function detect(tNow, W, H) {
    var t0 = performance.now(), res = null;
    try { res = detector.detectForVideo(video, tNow); detectFails = 0; }
    catch (e) { if (++detectFails >= 5) { detector = null; tracking = 'guide'; } }
    detectCost = 0.8 * detectCost + 0.2 * (performance.now() - t0);
    lastDetectAt = tNow;
    if (!res || !res.detections || !res.detections.length) return;
    var best = null;
    res.detections.forEach(function (d) {
      var area = d.boundingBox ? d.boundingBox.width * d.boundingBox.height : 0;
      if (d.keypoints && d.keypoints.length >= 4 && (!best || area > best.area)) best = { d: d, area: area };
    });
    if (!best) return;
    var kp = best.d.keypoints;                       // 0 right eye, 1 left eye, 2 nose tip, 3 mouth
    var x0 = kp[0].x * W, y0 = kp[0].y * H, x1 = kp[1].x * W, y1 = kp[1].y * H;
    if (x1 < x0) { var tx = x0, ty = y0; x0 = x1; y0 = y1; x1 = tx; y1 = ty; }
    var d = Math.hypot(x1 - x0, y1 - y0);
    if (d < 8) return;
    var m = { ex: (x0 + x1) / 2, ey: (y0 + y1) / 2, d: d };
    tilt = Math.abs(Math.atan2(y1 - y0, x1 - x0)) * 180 / Math.PI;
    lastScore = best.d.categories && best.d.categories[0] ? best.d.categories[0].score : 0;
    // smoothed, because single finds wobble by a pixel or so (0.4 s)
    if (!geo || tNow - lastSeen > 1500) geo = { ex: m.ex, ey: m.ey, d: m.d, t: tNow };
    else {
      var a = 1 - Math.exp(-(tNow - geo.t) / 400);
      geo.ex += a * (m.ex - geo.ex); geo.ey += a * (m.ey - geo.ey); geo.d += a * (m.d - geo.d); geo.t = tNow;
    }
    lastSeen = tNow;
    tr.aim(geo);
    // if the tracker has ended up on something that is not where the face finder sees the face, start it again
    var lv = tr.live();
    if (tr.hasFace() && lv.d && Math.hypot(lv.x - geo.ex, lv.y - geo.ey) > 0.6 * geo.d) { tr.reset(); tr.aim(geo); }
  }

  // With no detector, assume the face fills the on-screen oval.
  function guideGeometry(W, H) {
    var side = Math.min(W, H);
    return { ex: W / 2, ey: H * 0.45, d: side * 0.24 };
  }

  function luma(c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; }
  // Time between two runs of the face finder, in ms. During the scan it is 2 s or more: on a real laptop
  // (scan of 2026-12-02) every run of the face finder cost one camera frame, 135 frames of 1,800, although
  // the run itself took 13 ms. The tracker holds the face in between.
  function detectGap() { var g = clamp(detectCost * 10, 300, 2500); return recording ? Math.max(2000, g) : g; }
  // how long after the last find the face still counts as seen: two rounds of the face finder, at least 1 s
  function seenFor() { return Math.max(1000, 2 * detectGap() + 400); }

  // ---------------------------------------------------------------- what the page shows while positioning
  function status(W, H, tNow) {
    var side = Math.min(W, H), lv = tr.live(), has = tr.hasFace();
    var faceFound = tracking === 'guide' ? has : (has && tNow - lastSeen < seenFor());
    var w = tr.window();
    var faceL = lv.brightness || 0, bgL = luma(bgNow);
    var st = {
      tracking: tracking, face: !!faceFound, fps: Math.round(fpsLive),
      size: has && lv.d ? lv.d / side : 0, offX: has ? lv.x / W - 0.5 : 0, posY: has ? lv.y / H : 0.45,
      // where the face is, for the page's check that it stays put during the scan: the point between the eyes
      // (camera pixels) and the width of the face (2.3 times the distance between the eyes, as in the scan record)
      x: has ? lv.x : 0, y: has ? lv.y : 0, face_width: has && lv.d ? lv.d * 2.3 : 0,
      tilt: tilt, speed: lv.speed || 0, moving: lv.moving || 0,
      face_brightness: Math.round(faceL), background_brightness: Math.round(bgL),
      width: W, height: H
    };
    movingNow = Track.isMoving(st.moving, movingNow);
    // Once the face is in place every limit below is a little wider than it was on the way in, so a face
    // sitting right on a limit does not make the message switch back and forth (and the countdown start over).
    var inPlace = lastHint === 'ok' || lastHint === 'still';
    // the window around the face must fit inside the camera picture: that decides "closer", "back" and "centre"
    var out = 0, tooBig = false;
    if (w) {
      tooBig = w.w > 0.99 * W || w.h > 0.99 * H;
      out = Math.max(-w.x / w.w, -w.y / w.h, (w.x + w.w - W) / w.w, (w.y + w.h - H) / w.h);
    }
    // one plain instruction at a time, most important first
    if (tracking === 'loading') st.hint = 'wait';
    else if (!st.face) st.hint = 'no_face';
    else if (tracking === 'detector' && st.size < (inPlace ? 0.135 : 0.15)) st.hint = 'closer';
    else if (tracking === 'detector' && (tooBig || st.size > (inPlace ? 0.32 : 0.30))) st.hint = 'farther';
    else if (tracking === 'detector' && out > (inPlace ? 0.08 : 0.04)) st.hint = 'centre';
    else if (tracking === 'detector' && st.tilt > (inPlace ? 18 : 14)) st.hint = 'straight';
    else if (faceL < (inPlace ? 48 : 55)) st.hint = 'dark';
    else if (bgL > (inPlace ? 1.9 : 1.7) * faceL && faceL < (inPlace ? 92 : 100)) st.hint = 'backlit';
    else if (faceL > (inPlace ? 240 : 235)) st.hint = 'bright';
    else if (movingNow) st.hint = 'still';
    else st.hint = 'ok';
    lastHint = st.hint;
    st.light = faceL < 70 ? 'Dim' : (bgL > 1.7 * faceL && faceL < 100) ? 'Backlit' : faceL > 225 ? 'Very bright' : 'Good';
    return st;
  }

  // ---------------------------------------------------------------- recording
  function beginRecording(seconds) {
    var cap = Math.ceil(((seconds || 60) + 15) * 62);
    clocks = { cap: cap, tc: new Float64Array(cap), tm: new Float64Array(cap), tn: new Float64Array(cap), pf: new Float64Array(cap) };
    seenFlags = new Uint8Array(cap);
    cost = { read: 0, track: 0, n: 0, bg: 0, worst: 0 };
    checkHold();
    tr.begin(seconds || 60);
    recording = true;
  }

  // Stop a recording without keeping it (the page starts the minute again when the face has moved).
  function abortRecording() { recording = false; tr.end(); }

  function median(a) { var b = Array.prototype.slice.call(a).sort(function (x, y) { return x - y; }); var h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; }

  // Which clock to trust for frame times: the camera's capture time if the browser gives it for (nearly) every
  // frame, else the stream's own clock, else the time the browser showed the frame.
  function pickClock(n) {
    var order = [['tc', 'camera capture time'], ['tm', 'stream time'], ['tn', 'display time']];
    for (var i = 0; i < order.length; i++) {
      var a = clocks[order[i][0]], gaps = [], good = 0, last = NaN;
      for (var j = 0; j < n; j++) {
        if (!(a[j] === a[j])) continue;                       // not given for this frame
        if (last === last && a[j] > last) gaps.push(a[j] - last);
        if (!(last === last) || a[j] > last) { last = a[j]; good++; }
      }
      if (good < 0.97 * n || gaps.length < 30) continue;
      var med = median(gaps);
      if (med < 8 || med > 160) continue;
      return { key: order[i][0], name: order[i][1] };
    }
    return { key: 'tn', name: 'display time' };
  }

  function endRecording() {
    recording = false;
    var rec = tr.end(), inf = info(), settings = cameraSettings();
    var empty = { t: [], bg: [], pos: [], ok: [], cells: null, meta: { frames: rec ? rec.frames : 0 } };
    if (!rec || rec.frames < 30) return empty;
    var n = rec.frames, NC = rec.cell_count, clock = pickClock(n), src = clocks[clock.key];
    // keep the frames whose time moves forward on the chosen clock (a frame shown twice is dropped)
    var keep = [], lastT = -Infinity, missed = 0, lastPf = -1;
    for (var i = 0; i < n; i++) {
      var tt = src[i];
      if (!(tt === tt) || tt <= lastT) continue;
      lastT = tt; keep.push(i);
      if (clocks.pf[i] >= 0 && lastPf >= 0) missed += Math.max(0, clocks.pf[i] - lastPf - 1);
      if (clocks.pf[i] >= 0) lastPf = clocks.pf[i];
    }
    var m = keep.length;
    if (m < 30) return empty;
    var t0 = src[keep[0]], scan = { t: new Array(m), bg: new Array(m), pos: new Array(m), ok: new Array(m) };
    var cells = new Float32Array(m * NC * 3), cellOk = new Uint8Array(m * NC), q, f;
    // The background: frames on which it was not read (the face finder ran instead, or the device is slow)
    // get the value on the straight line between the readings before and after.
    var bgAt = [], bgVal = [], j = 0;
    for (q = 0; q < m; q++) { f = keep[q]; if (rec.bgSeen[f]) { bgAt.push(src[f]); bgVal.push([rec.bg[f * 3], rec.bg[f * 3 + 1], rec.bg[f * 3 + 2]]); } }
    for (q = 0; q < m; q++) {
      f = keep[q];
      scan.t[q] = Math.round((src[f] - t0) * 100) / 100;
      if (!bgAt.length) scan.bg[q] = [0, 0, 0];
      else {
        while (j + 1 < bgAt.length && bgAt[j + 1] <= src[f]) j++;
        var b0 = bgVal[j], b1 = j + 1 < bgAt.length ? bgVal[j + 1] : b0;
        var u = j + 1 < bgAt.length && src[f] > bgAt[j] ? (src[f] - bgAt[j]) / (bgAt[j + 1] - bgAt[j]) : 0;
        scan.bg[q] = [Math.round((b0[0] + u * (b1[0] - b0[0])) * 100) / 100, Math.round((b0[1] + u * (b1[1] - b0[1])) * 100) / 100, Math.round((b0[2] + u * (b1[2] - b0[2])) * 100) / 100];
      }
      scan.pos[q] = [Math.round(rec.pos[f * 3] * 100) / 100, Math.round(rec.pos[f * 3 + 1] * 100) / 100, Math.round(rec.pos[f * 3 + 2] * 100) / 100];
      scan.ok[q] = rec.ok[f] && seenFlags[f] ? 1 : 0;
      cells.set(rec.cells.subarray(f * NC * 3, (f + 1) * NC * 3), q * NC * 3);
      cellOk.set(rec.cellOk.subarray(f * NC, (f + 1) * NC), q * NC);
    }
    scan.cells = { count: NC, data: cells, ok: cellOk, layout: rec.layout };
    scan.meta = {
      frames: m, frame_clock: clock.name, frames_missed_by_page: missed,
      tracking: tracking === 'detector' ? 'Face detector' : 'On-screen guide',
      camera_label: inf.label, width: inf.width, height: inf.height, fps_reported: inf.fps_reported,
      track_face_ms: Math.round(detectCost),
      read_ms: cost.n ? Math.round(cost.read / cost.n * 10) / 10 : null,          // drawing and reading the face window, average per frame
      track_ms: cost.n ? Math.round(cost.track / cost.n * 10) / 10 : null,        // following the face and reading the cells, average per frame
      slowest_frame_ms: Math.round(cost.worst), tracker_restarts: rec.restarts, capture: 'cells-1',
      background_frames: cost.bg,                                                 // frames on which the background was read as well
      camera_settings: settings,
      camera_hold: held ? { asked: held.asked.join(' and '), kept: !!held.kept, note: held.note } : null     // exposure and white balance held for the scan (see hold)
    };
    return scan;
  }

  return {
    preload: preload, start: start, stop: stop, info: info,
    beginRecording: beginRecording, endRecording: endRecording, abortRecording: abortRecording, hold: hold, release: release,
    setStatusListener: function (fn) { onStatus = fn; },
    trackingMode: function () { return tracking; },
    useGuide: function () { forceGuide = true; detector = null; tracking = 'guide'; },
    liveColours: function () { var c = tr ? tr.live().colour : [0, 0, 0]; return { fh: c }; },
    _guideGeometry: guideGeometry
  };
})();
