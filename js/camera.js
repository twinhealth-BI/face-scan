/*
 * Twin face scan - camera
 *
 * Opens the front camera, finds the face, and for every camera frame records
 *   - the real time of the frame (from the camera, never an assumed frame rate)
 *   - the average colour of three skin areas: forehead and both cheeks
 *   - the average colour of the background (top corners of the picture)
 *   - where the face is and how big it is
 * The video itself is never stored or sent anywhere: only these averages leave this file.
 *
 * Taking the colours is kept very light (a few thousand pixels a frame) and face finding runs
 * only a few times a second, so slower phones keep nearly every camera frame.
 */
window.TwinCamera = (function () {
  'use strict';

  var video = null, stream = null, track = null;
  var detector = null, detectorPromise = null, tracking = 'loading';   // 'loading' | 'detector' | 'guide'
  var running = false, recording = false, frames = [];
  var geo = null, lastSeen = -1e9, lastDetectAt = -1e9, detectEvery = 120, detectCost = 20, detectFails = 0;
  var speed = 0, lastPos = null, lastFrameAt = 0, frameCount = 0, fpsLive = 0;
  var onStatus = null, lastStatusAt = 0;
  var live = { fh: [0, 0, 0], cl: [0, 0, 0], cr: [0, 0, 0], bg: [0, 0, 0] };
  var forceGuide = false;      // set when the person chooses to scan with the on-screen guide alone

  // one small canvas holds all five colour patches side by side
  var TILE = { fh: { x: 0, w: 64, h: 24 }, cl: { x: 64, w: 32, h: 24 }, cr: { x: 96, w: 32, h: 24 }, b1: { x: 128, w: 16, h: 8 }, b2: { x: 144, w: 16, h: 8 } };
  var canvas = document.createElement('canvas');
  canvas.width = 160; canvas.height = 24;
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
    running = true; geo = null; lastSeen = -1e9; speed = 0; lastPos = null; frameCount = 0;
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

  function stop() {
    running = false; recording = false;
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
    handle(now, meta);
    video.requestVideoFrameCallback(onFrame);
  }

  function handle(now, meta) {
    var W = video.videoWidth, H = video.videoHeight;
    if (!W || !H) return;
    var tNow = performance.now();
    frameCount++;
    if (lastFrameAt) { var inst = 1000 / Math.max(1, tNow - lastFrameAt); fpsLive = fpsLive ? 0.9 * fpsLive + 0.1 * inst : inst; }
    lastFrameAt = tNow;

    // 1. colours first, so they belong to exactly this frame
    var g = geo || guideGeometry(W, H);
    var faceOk = tracking === 'guide' ? true : (tNow - lastSeen < 700);
    var rects = areaRects(g, W, H);
    var s = sample(rects, W, H);
    if (s) live = s;

    if (recording && s) {
      frames.push({
        tm: meta && meta.mediaTime != null ? meta.mediaTime * 1000 : null,     // the stream's own clock
        tc: meta && meta.captureTime != null ? meta.captureTime : null,       // when the camera captured it
        tn: now,                                                              // when the browser showed it
        pf: meta && meta.presentedFrames != null ? meta.presentedFrames : null,
        fh: s.fh, cl: s.cl, cr: s.cr, bg: s.bg,
        pos: [Math.round(g.ex * 10) / 10, Math.round(g.ey * 10) / 10, Math.round(g.d * 2.3 * 10) / 10],
        ok: faceOk ? 1 : 0
      });
    }

    // 2. face finding, a few times a second (never more than a fifth of the time)
    if (detector && tNow - lastDetectAt >= detectEvery) detect(tNow, W, H);

    // 3. tell the page how things look, ten times a second
    if (onStatus && tNow - lastStatusAt >= 100) { lastStatusAt = tNow; onStatus(status(W, H, tNow, rects)); }
  }

  function detect(tNow, W, H) {
    var t0 = performance.now(), res = null;
    try { res = detector.detectForVideo(video, tNow); detectFails = 0; }
    catch (e) { if (++detectFails >= 5) { detector = null; tracking = 'guide'; } }
    detectCost = 0.8 * detectCost + 0.2 * (performance.now() - t0);
    detectEvery = clamp(detectCost * 5, 120, 800);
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
    var m = { ex: (x0 + x1) / 2, ey: (y0 + y1) / 2, d: d, ang: Math.atan2(y1 - y0, x1 - x0),
              score: best.d.categories && best.d.categories[0] ? best.d.categories[0].score : 0 };
    // movement, in face-widths a second
    if (lastPos) {
      var dt = Math.max(0.02, (tNow - lastPos.t) / 1000);
      var v = Math.hypot(m.ex - lastPos.ex, m.ey - lastPos.ey, (m.d - lastPos.d) * 2.3) / (m.d * 2.3) / dt;
      speed = 0.6 * speed + 0.4 * v;
    }
    lastPos = { ex: m.ex, ey: m.ey, d: m.d, t: tNow };
    // smooth the geometry so the colour patches glide instead of jumping (time constant a quarter of a second)
    if (!geo || tNow - lastSeen > 1500) geo = m;
    else {
      var a = 1 - Math.exp(-(tNow - geo.t) / 250);
      geo.ex += a * (m.ex - geo.ex); geo.ey += a * (m.ey - geo.ey); geo.d += a * (m.d - geo.d); geo.ang += a * (m.ang - geo.ang);
      geo.score = m.score;
    }
    geo.t = tNow; lastSeen = tNow;
  }

  // With no detector, assume the face fills the on-screen oval.
  function guideGeometry(W, H) {
    var side = Math.min(W, H);
    return { ex: W / 2, ey: H * 0.43, d: side * 0.25, ang: 0, score: 0, t: 0 };
  }

  /*
   * Skin areas, measured from the eyes (d = distance between the eyes):
   *   forehead: centred 0.82 d above the eye line, 1.10 d wide, 0.42 d tall  (between eyebrows and hairline)
   *   cheeks:   centred 0.66 d to each side and 0.70 d below the eye line, 0.50 d wide, 0.40 d tall
   *             (below glasses, beside the nose, above the beard line)
   * Background: the two top corners of the picture.
   */
  function areaRects(g, W, H) {
    var ux = Math.cos(g.ang), uy = Math.sin(g.ang);          // along the eye line
    var dxn = -uy, dyn = ux;                                  // towards the chin
    function rect(cx, cy, w, h) {
      var x = clamp(cx - w / 2, 0, W - 2), y = clamp(cy - h / 2, 0, H - 2);
      return { x: x, y: y, w: clamp(w, 2, W - x), h: clamp(h, 2, H - y) };
    }
    var d = g.d;
    return {
      fh: rect(g.ex - 0.82 * d * dxn, g.ey - 0.82 * d * dyn, 1.10 * d, 0.42 * d),
      cl: rect(g.ex - 0.66 * d * ux + 0.70 * d * dxn, g.ey - 0.66 * d * uy + 0.70 * d * dyn, 0.50 * d, 0.40 * d),
      cr: rect(g.ex + 0.66 * d * ux + 0.70 * d * dxn, g.ey + 0.66 * d * uy + 0.70 * d * dyn, 0.50 * d, 0.40 * d),
      b1: { x: W * 0.02, y: H * 0.02, w: W * 0.14, h: H * 0.10 },
      b2: { x: W * 0.84, y: H * 0.02, w: W * 0.14, h: H * 0.10 }
    };
  }

  function sample(rects, W, H) {
    try {
      Object.keys(TILE).forEach(function (k) {
        var r = rects[k], t = TILE[k];
        ctx.drawImage(video, r.x, r.y, r.w, r.h, t.x, 0, t.w, t.h);
      });
      var data = ctx.getImageData(0, 0, 160, 24).data, out = {};
      Object.keys(TILE).forEach(function (k) {
        var t = TILE[k], sr = 0, sg = 0, sb = 0, n = t.w * t.h;
        for (var y = 0; y < t.h; y++) {
          var p = (y * 160 + t.x) * 4;
          for (var x = 0; x < t.w; x++, p += 4) { sr += data[p]; sg += data[p + 1]; sb += data[p + 2]; }
        }
        out[k] = [sr / n, sg / n, sb / n];
      });
      return {
        fh: round3(out.fh), cl: round3(out.cl), cr: round3(out.cr),
        bg: round3([(out.b1[0] + out.b2[0]) / 2, (out.b1[1] + out.b2[1]) / 2, (out.b1[2] + out.b2[2]) / 2])
      };
    } catch (e) { return null; }
  }
  function round3(a) { return [Math.round(a[0] * 1000) / 1000, Math.round(a[1] * 1000) / 1000, Math.round(a[2] * 1000) / 1000]; }
  function luma(c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; }

  // ---------------------------------------------------------------- what the page shows while positioning
  function status(W, H, tNow, rects) {
    var side = Math.min(W, H), g = geo;
    var faceFound = tracking === 'guide' ? true : (g && tNow - lastSeen < 700);
    var faceL = (luma(live.fh) + luma(live.cl) + luma(live.cr)) / 3, bgL = luma(live.bg);
    var st = {
      tracking: tracking, face: !!faceFound, fps: Math.round(fpsLive),
      size: g ? g.d / side : 0, offX: g ? g.ex / W - 0.5 : 0, posY: g ? g.ey / H : 0.43,
      tilt: g ? Math.abs(g.ang) * 180 / Math.PI : 0, speed: speed,
      face_brightness: Math.round(faceL), background_brightness: Math.round(bgL),
      rects: rects, geo: g, width: W, height: H
    };
    // one plain instruction at a time, most important first
    if (tracking === 'loading') st.hint = 'wait';
    else if (!st.face) st.hint = 'no_face';
    else if (tracking === 'detector' && st.size < 0.13) st.hint = 'closer';
    else if (tracking === 'detector' && st.size > 0.42) st.hint = 'farther';
    else if (tracking === 'detector' && (Math.abs(st.offX) > 0.2 || st.posY < 0.2 || st.posY > 0.62)) st.hint = 'centre';
    else if (tracking === 'detector' && st.tilt > 14) st.hint = 'straight';
    else if (faceL < 55) st.hint = 'dark';
    else if (bgL > 1.7 * faceL && faceL < 100) st.hint = 'backlit';
    else if (faceL > 235) st.hint = 'bright';
    else if (tracking === 'detector' && st.speed > 0.2) st.hint = 'still';
    else st.hint = 'ok';
    st.light = faceL < 70 ? 'Dim' : (bgL > 1.7 * faceL && faceL < 100) ? 'Backlit' : faceL > 225 ? 'Very bright' : 'Good';
    return st;
  }

  // ---------------------------------------------------------------- recording
  function beginRecording() { frames = []; recording = true; }

  function median(a) { var b = a.slice().sort(function (x, y) { return x - y; }); var h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; }

  // Which clock to trust for frame times: the camera's capture time if the browser gives it,
  // else the stream's own clock, else the time the browser showed the frame.
  function pickClock(fr) {
    var order = [['tc', 'camera capture time'], ['tm', 'stream time'], ['tn', 'display time']];
    for (var i = 0; i < order.length; i++) {
      var k = order[i][0], okAll = true, gaps = [];
      for (var j = 0; j < fr.length; j++) {
        if (fr[j][k] == null) { okAll = false; break; }
        if (j > 0) { var gp = fr[j][k] - fr[j - 1][k]; if (gp <= 0) { okAll = false; break; } gaps.push(gp); }
      }
      if (!okAll || gaps.length < 30) continue;
      var med = median(gaps);
      if (med < 8 || med > 160) continue;
      return { key: k, name: order[i][1] };
    }
    return { key: 'tn', name: 'display time' };
  }

  function endRecording() {
    recording = false;
    var fr = frames; frames = [];
    if (fr.length < 30) return { t: [], rois: { fh: [], cl: [], cr: [] }, bg: [], pos: [], ok: [], meta: { frames: fr.length } };
    // drop exact repeats of the display clock, then choose the clock
    var clock = pickClock(fr), t0 = fr[0][clock.key];
    var scan = { t: [], rois: { fh: [], cl: [], cr: [] }, bg: [], pos: [], ok: [] };
    var lastT = -1, missed = 0;
    for (var i = 0; i < fr.length; i++) {
      var tt = fr[i][clock.key] - t0;
      if (tt <= lastT) continue;
      lastT = tt;
      scan.t.push(Math.round(tt * 100) / 100);
      scan.rois.fh.push(fr[i].fh); scan.rois.cl.push(fr[i].cl); scan.rois.cr.push(fr[i].cr);
      scan.bg.push(fr[i].bg); scan.pos.push(fr[i].pos); scan.ok.push(fr[i].ok);
      if (i > 0 && fr[i].pf != null && fr[i - 1].pf != null) missed += Math.max(0, fr[i].pf - fr[i - 1].pf - 1);
    }
    var inf = info();
    scan.meta = {
      frames: scan.t.length, frame_clock: clock.name, frames_missed_by_page: missed,
      tracking: tracking === 'detector' ? 'Face detector' : 'On-screen guide',
      camera_label: inf.label, width: inf.width, height: inf.height, fps_reported: inf.fps_reported,
      track_face_ms: Math.round(detectCost)
    };
    return scan;
  }

  return {
    preload: preload, start: start, stop: stop, info: info,
    beginRecording: beginRecording, endRecording: endRecording,
    setStatusListener: function (fn) { onStatus = fn; },
    trackingMode: function () { return tracking; },
    useGuide: function () { forceGuide = true; detector = null; tracking = 'guide'; },
    liveColours: function () { return live; },
    _areaRects: areaRects, _guideGeometry: guideGeometry
  };
})();
