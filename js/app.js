/*
 * Twin face scan - the page flow
 *
 *   details -> get ready (position, tips) -> scan (line up, 3-2-1, 60 s) -> results (or "scan again")
 *
 * Every attempt is saved to the sheet, with or without a reading, so the share of scans that
 * give a reading can be watched.
 */
(function () {
  'use strict';
  var cfg = window.TWIN_CONFIG, Cam = window.TwinCamera, Track = window.TwinTrack, Store = window.TwinStore, Report = window.TwinReport, Calc = window.TwinCalc;
  var $ = function (id) { return document.getElementById(id); };
  var state = { person: null, attempt: 0, scan: null, res: null, model: null, head: null, scanId: '', startEpoch: 0, live: null, cond: null, org: '' };
  window.TwinScanState = state;                    // read by the automated tests

  // org code from the link, e.g. ...?org=CAMP-CHN-01 (letters, numbers, dash, underscore only)
  (function () {
    var m = /[?&]org=([A-Za-z0-9_-]{1,40})/.exec(location.search);
    state.org = m ? m[1] : '';
  })();

  // ------------------------------------------------------------------ screens
  function show(id) {
    ['s-details', 's-ready', 's-scan', 's-result'].forEach(function (s) { $(s).classList.toggle('is-on', s === id); });
    var step = id === 's-details' ? 0 : id === 's-result' ? 2 : 1;
    Array.prototype.forEach.call(document.querySelectorAll('.steps li'), function (li, i) {
      li.classList.toggle('is-now', i === step); li.classList.toggle('is-done', i < step);
    });
    window.scrollTo(0, 0);
  }

  // ------------------------------------------------------------------ details form
  var form = $('f-details');
  function radio(name) { var el = form.querySelector('input[name="' + name + '"]:checked'); return el ? el.value : ''; }
  function num(name) { var v = form.elements[name] ? String(form.elements[name].value).trim() : ''; return v === '' ? null : Number(v); }

  Array.prototype.forEach.call(form.querySelectorAll('input[name="height_unit"]'), function (el) {
    el.addEventListener('change', function () { var ft = radio('height_unit') === 'ft'; $('h-cm').hidden = ft; $('h-ft').hidden = !ft; });
  });
  Array.prototype.forEach.call(form.querySelectorAll('input[name="waist_unit"]'), function (el) {
    el.addEventListener('change', function () { $('waist-suffix').textContent = radio('waist_unit'); });
  });

  function setErr(key, msg) {
    var p = form.querySelector('.err[data-for="' + key + '"]');
    if (p) { p.textContent = msg || ''; var f = p.closest('.field'); if (f) f.classList.toggle('bad', !!msg); }
    return !msg;
  }

  // Mobile numbers are stored as "+91 98765 43210" (with spaces, so the sheet keeps them as text)
  function mobileFormat(raw) {
    var plus = /^\s*\+/.test(raw), d = String(raw).replace(/\D/g, '');
    if (!plus && d.length === 11 && d[0] === '0') d = d.slice(1);
    if (!plus && d.length === 12 && d.slice(0, 2) === '91') { plus = true; }
    if (!plus && d.length === 10 && /^[6-9]/.test(d)) return '+91 ' + d.slice(0, 5) + ' ' + d.slice(5);
    if (plus && d.length === 12 && d.slice(0, 2) === '91' && /^[6-9]/.test(d[2])) return '+91 ' + d.slice(2, 7) + ' ' + d.slice(7);
    if (plus && d.length >= 8 && d.length <= 15) return '+' + d.slice(0, d.length - 10) + ' ' + d.slice(-10, -5) + ' ' + d.slice(-5);
    return '';
  }

  function readForm() {
    var ok = true, p = {};
    p.name = Store.clean(form.elements.name.value);
    ok = setErr('name', p.name.length >= 2 ? '' : 'Enter your full name.') && ok;
    p.mobile = mobileFormat(form.elements.mobile.value);
    ok = setErr('mobile', p.mobile ? '' : 'Enter a 10-digit mobile number.') && ok;
    p.email = Store.clean(form.elements.email.value).toLowerCase();
    ok = setErr('email', /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p.email) ? '' : 'Enter an email address, like name@example.com.') && ok;
    p.age = num('age');
    ok = setErr('age', p.age != null && p.age >= 18 && p.age <= 95 ? '' : 'Enter an age from 18 to 95.') && ok;
    p.sex = radio('sex');
    ok = setErr('sex', p.sex ? '' : 'Choose one.') && ok;
    if (radio('height_unit') === 'ft') {
      var ft = num('height_ft'), inch = num('height_in') || 0;
      p.height_cm = ft != null ? Math.round((ft * 12 + inch) * 2.54 * 10) / 10 : null;
    } else p.height_cm = num('height_cm');
    ok = setErr('height', p.height_cm != null && p.height_cm >= 120 && p.height_cm <= 220 ? '' : 'Enter a height from 120 to 220 cm (4 ft to 7 ft 2 in).') && ok;
    p.weight_kg = num('weight');
    ok = setErr('weight', p.weight_kg != null && p.weight_kg >= 30 && p.weight_kg <= 250 ? '' : 'Enter a weight from 30 to 250 kg.') && ok;
    var waist = num('waist');
    p.waist_cm = waist == null ? null : Math.round((radio('waist_unit') === 'in' ? waist * 2.54 : waist) * 10) / 10;
    ok = setErr('waist', p.waist_cm != null && p.waist_cm >= 50 && p.waist_cm <= 200
      ? '' : (radio('waist_unit') === 'in' ? 'Enter a waist from 20 to 78 inches.' : 'Enter a waist from 50 to 200 cm.')) && ok;
    p.member_id = Store.clean(form.elements.member_id.value);
    // device readings are optional, but must make sense when given
    p.bp_sys = num('bp_sys'); p.bp_dia = num('bp_dia'); p.spo2 = num('spo2'); p.device_pulse = num('device_pulse');
    var dmsg = '';
    if ((p.bp_sys == null) !== (p.bp_dia == null)) dmsg = 'Enter both blood pressure numbers, or leave both empty.';
    else if (p.bp_sys != null && !(p.bp_sys >= 70 && p.bp_sys <= 250 && p.bp_dia >= 40 && p.bp_dia <= 150 && p.bp_sys > p.bp_dia)) dmsg = 'Check the blood pressure numbers. Systolic is the higher one.';
    else if (p.spo2 != null && !(p.spo2 >= 70 && p.spo2 <= 100)) dmsg = 'Oxygen level is a number from 70 to 100.';
    else if (p.device_pulse != null && !(p.device_pulse >= 30 && p.device_pulse <= 220)) dmsg = 'Pulse is a number from 30 to 220.';
    if (dmsg) form.querySelector('details.more').open = true;
    ok = setErr('device', dmsg) && ok;
    p.consent = form.elements.consent.checked;
    ok = setErr('consent', p.consent ? '' : 'Tick the box to continue.') && ok;
    return ok ? p : null;
  }

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var p = readForm();
    if (!p) {
      var first = form.querySelector('.err:not(:empty)');
      if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    state.person = p;
    Cam.preload();                                   // start loading the face finder while the tips are read
    show('s-ready');
  });
  $('b-back-details').addEventListener('click', function () { show('s-details'); });

  // ------------------------------------------------------------------ scan
  var HINTS = {
    wait: 'Getting the camera ready', no_face: 'Bring your face inside the oval', closer: 'Move a little closer',
    farther: 'Move a little back', centre: 'Centre your face in the oval', straight: 'Keep your head straight',
    dark: 'Too dark. Face a window or switch on a light', backlit: 'Your face is in shade. Turn to face a window or a lamp',
    bright: 'Too bright. Move out of direct light', still: 'Hold still', ok: 'Good. Hold still'
  };
  var phase = 'idle', okSince = 0, badSince = 0, phaseAt = 0, lostSince = 0, openedAt = 0, wakeLock = null, traceBuf = [], rafId = 0;
  var condSum = null;
  /*
   * The face must keep its place during the minute. If it shifts, the minute starts again at once and the
   * person is told, in place of a scan that runs to the end and then gives no reading. What counts as a shift
   * is worked out in track.js (steadiness): more than 10% of the width of the face away from where it has
   * been lately, or 8% nearer or farther, for half a second. Slow drift of a phone held in the hand is followed
   * and is not a shift.
   * The minute is started again at most twice. After that the scan runs to its end whatever happens, so
   * nobody is kept in front of the camera for more than about three minutes.
   */
  var AGAIN_MOST = 2, AGAIN_TEXT = 'Your face moved. The minute starts again: keep still';
  var steady = null, startedAgain = 0;
  var shown = { key: 'wait', next: '', since: 0 };      // the message on the screen while lining up

  function setHint(text, warn) { var h = $('hint'); h.textContent = text; h.classList.toggle('is-warn', !!warn); }
  function setRing(frac) { $('ring').style.strokeDashoffset = String(100 - 100 * Math.max(0, Math.min(1, frac))); }

  function cameraError(e) {
    var n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'The camera is blocked for this page. Allow the camera in your browser settings, then open the camera again.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No front camera was found on this device.';
    if (n === 'NotReadableError' || n === 'AbortError') return 'Another app is using the camera. Close it and open the camera again.';
    if (n === 'NoCameraApi') return 'This browser cannot open the camera. Open this link in Chrome or Safari.';
    return 'The camera could not be opened. Open this link in Chrome or Safari and try again.';
  }

  $('b-open').addEventListener('click', openCamera);
  function posture() { var el = document.querySelector('input[name="posture"]:checked'); return el ? el.value : 'Sitting'; }
  function openCamera() {
    var btn = $('b-open');
    if (state.person) state.person.posture = posture();
    btn.disabled = true; btn.textContent = 'Opening camera';
    Cam.preload();
    Cam.start($('video')).then(function (info) {
      btn.disabled = false; btn.textContent = 'Open camera';
      if (info.width && info.height) $('stage').style.aspectRatio = info.width + ' / ' + info.height;
      show('s-scan');
      phase = 'position'; okSince = 0; openedAt = performance.now(); lostSince = 0; startedAgain = 0; shown = { key: 'wait', next: '', since: 0 };
      $('b-start-anyway').hidden = true; $('count').hidden = true; $('timer').textContent = ''; $('pct').textContent = '';
      setRing(0); setHint(HINTS.wait);
      Cam.setStatusListener(onStatus);
      traceBuf = []; cancelAnimationFrame(rafId); rafId = requestAnimationFrame(drawTrace);
      if (navigator.wakeLock && navigator.wakeLock.request) navigator.wakeLock.request('screen').then(function (w) { wakeLock = w; }).catch(function () { });
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = 'Open camera';
      var help = document.querySelector('#s-ready .help.center');
      help.textContent = cameraError(e); help.style.color = 'var(--stop)';
    });
  }

  function closeCamera() {
    phase = 'idle';
    Cam.setStatusListener(null); Cam.stop();
    cancelAnimationFrame(rafId);
    if (wakeLock) { try { wakeLock.release(); } catch (e) { /* ignore */ } wakeLock = null; }
  }
  $('b-cancel').addEventListener('click', function () { closeCamera(); show('s-ready'); });
  $('b-start-anyway').addEventListener('click', function () { Cam.useGuide(); $('b-start-anyway').hidden = true; startCountdown(performance.now()); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && (phase === 'scan' || phase === 'again' || phase === 'countdown' || phase === 'position')) { closeCamera(); show('s-ready'); }
  });

  function onStatus(st) {
    state.live = st;
    var now = performance.now(), secs = cfg.SCAN_SECONDS;
    $('stage').classList.toggle('is-good', st.hint === 'ok');
    if (phase === 'position') {
      // a new message must hold for 0.3 s before it replaces the one on the screen, so nothing flashes by
      if (st.hint !== shown.key) {
        if (st.hint !== shown.next) { shown.next = st.hint; shown.since = now; }
        if (now - shown.since >= 300) shown.key = st.hint;
      } else shown.next = st.hint;
      setHint(HINTS[shown.key] || HINTS.wait, shown.key !== 'ok' && shown.key !== 'wait');
      if (st.hint === 'ok') { if (!okSince) okSince = now; if (now - okSince >= 1500) startCountdown(now); }
      else okSince = 0;
      // never leave a person stuck: after 15 s offer to start anyway; if the face finder has not loaded by then, use the guide
      if (now - openedAt > 15000) {
        if (st.tracking === 'loading') Cam.useGuide();
        $('b-start-anyway').hidden = false;
      }
    } else if (phase === 'countdown') {
      var left = 3 - Math.floor((now - phaseAt) / 1000);
      // out of place for half a second: back to lining up (one look that says so is not enough to stop the countdown)
      if (st.hint !== 'ok' && st.hint !== 'still' && st.tracking === 'detector') { if (!badSince) badSince = now; } else badSince = 0;
      if (badSince && now - badSince >= 500) { phase = 'position'; okSince = 0; badSince = 0; $('count').hidden = true; Cam.release('let go: lining up again'); return; }
      if (left <= 0) startScan(now);
      else { $('count').hidden = false; $('count').textContent = String(left); setHint('Hold still. Starting'); }
    } else if (phase === 'again') {
      // the face has shifted: the message stays up until the face is steady in its new place and the message has had
      // time to be read (2.5 s), then the minute starts again. If something else is in the way by then (face out of
      // the oval, too dark), that is said in its place.
      var good = st.hint === 'ok';
      if (now - phaseAt >= 2500 && !good && st.hint !== 'still') setHint(HINTS[st.hint] || HINTS.wait, true);
      else setHint(AGAIN_TEXT, true);
      if (good) { if (!okSince) okSince = now; } else okSince = 0;
      if ((okSince && now - okSince >= 1500 && now - phaseAt >= 2500) || now - phaseAt > 20000) startScan(now);
    } else if (phase === 'scan') {
      var el = (now - phaseAt) / 1000;
      setRing(el / secs);
      $('pct').textContent = Math.min(100, Math.floor(100 * el / secs)) + '%';
      $('timer').textContent = Math.max(0, Math.ceil(secs - el)) + ' s left';
      if (!st.face) { if (!lostSince) lostSince = now; setHint('Face not found. Look at the camera', true); }
      else {
        lostSince = 0;
        // During the minute nothing is asked for that needs the person to move. Up to version 2.2 the messages
        // about the light came up here as well ("Turn to face a window or a lamp"). On two real scans of
        // 2026-12-02 that message was on from 6 seconds into the minute on one, and came on 10 times on the
        // other, 5 of them in the first 5 seconds; on both, the face shifted soon after (13 and 9 seconds in)
        // and the scan gave no reading. The light is checked before the countdown.
        if (st.hint === 'still') setHint('Hold still', true);
        else setHint('Reading. Keep still and breathe normally');
        // has the face kept its place? (track.js, steadiness)
        if (steady && steady.look(now, st.x, st.y, st.face_width) && startedAgain < AGAIN_MOST) return startAgain(now);
      }
      // running averages of the conditions during the scan
      condSum.n++; condSum.face += st.face_brightness; condSum.bg += st.background_brightness;
      condSum.light[st.light] = (condSum.light[st.light] || 0) + 1;
      if (lostSince && now - lostSince > 6000) return finishScan('face_lost');
      if (el >= secs) finishScan('');
    }
  }

  // From the countdown on, the camera's exposure and white balance are held still where the phone allows it
  // (camera.js, hold). HOLD_CAMERA in config.js: 'on' for every scan, 'test' for the test link only, 'off'.
  function startCountdown(now) {
    phase = 'countdown'; phaseAt = now; badSince = 0;
    if (cfg.HOLD_CAMERA === 'on' || (cfg.HOLD_CAMERA === 'test' && state.diag)) Cam.hold();
  }

  // The face shifted during the minute: what was recorded so far is let go, the person is told, and the minute
  // starts again as soon as the face is steady in its new place (see the 'again' step in onStatus).
  function startAgain(now) {
    startedAgain++;
    Cam.abortRecording();
    phase = 'again'; phaseAt = now; okSince = 0;
    setRing(0); $('pct').textContent = ''; $('timer').textContent = '';
    setHint(AGAIN_TEXT, true);
  }

  function startScan(now) {
    phase = 'scan'; phaseAt = now; lostSince = 0;
    steady = Track.steadiness();
    $('count').hidden = true; $('b-start-anyway').hidden = true;
    condSum = { n: 0, face: 0, bg: 0, light: {} };
    state.startEpoch = Date.now();
    Cam.beginRecording(cfg.SCAN_SECONDS);
  }

  // live trace under the picture: the green of the forehead with its slow drift removed
  function drawTrace() {
    rafId = requestAnimationFrame(drawTrace);
    var c = $('trace'), g = c.getContext('2d'), now = performance.now(), col = Cam.liveColours();
    var last = traceBuf[traceBuf.length - 1];
    if (!last || last.v !== col.fh[1]) traceBuf.push({ t: now, v: col.fh[1] });
    while (traceBuf.length && now - traceBuf[0].t > 7000) traceBuf.shift();
    g.clearRect(0, 0, c.width, c.height);
    if (traceBuf.length < 20 || phase === 'position') return;
    var n = traceBuf.length, y = new Array(n), i, j;
    for (i = 0; i < n; i++) {                       // remove a one-second moving average, then smooth lightly
      var s = 0, k = 0;
      for (j = i; j >= 0 && traceBuf[i].t - traceBuf[j].t <= 1000; j--) { s += traceBuf[j].v; k++; }
      y[i] = traceBuf[i].v - s / k;
    }
    for (i = n - 1; i >= 2; i--) y[i] = (y[i] + y[i - 1] + y[i - 2]) / 3;
    var lo = Infinity, hi = -Infinity;
    for (i = 5; i < n; i++) { if (y[i] < lo) lo = y[i]; if (y[i] > hi) hi = y[i]; }
    var span = Math.max(hi - lo, 0.15);
    g.lineWidth = 3; g.lineJoin = 'round'; g.strokeStyle = '#AD2576'; g.beginPath();
    for (i = 5; i < n; i++) {
      var x = c.width * (1 - (now - traceBuf[i].t) / 7000), yy = c.height * (0.15 + 0.7 * (y[i] - lo) / span);
      if (i === 5) g.moveTo(x, yy); else g.lineTo(x, yy);
    }
    g.stroke();
  }

  // ------------------------------------------------------------------ after the scan
  function finishScan(forced) {
    if (phase !== 'scan') return;
    phase = 'analyse';
    var scan = Cam.endRecording();
    // how often the minute was started again because the face had shifted, and the farthest the face went in
    // the minute that was kept: from its place, and from where it started (shares of the width of the face)
    if (scan.meta) { scan.meta.started_again = startedAgain; scan.meta.farthest = steady ? steady.farthest() : null; }
    var cond = condSum && condSum.n ? {
      face: Math.round(condSum.face / condSum.n), bg: Math.round(condSum.bg / condSum.n),
      light: Object.keys(condSum.light).sort(function (a, b) { return condSum.light[b] - condSum.light[a]; })[0]
    } : { face: null, bg: null, light: '' };
    setRing(1); setHint('Working out your readings'); $('timer').textContent = ''; $('pct').textContent = forced ? '' : '100%';
    closeCamera();
    state.attempt++;
    setTimeout(function () {
      var res;
      // a weak reading only for a person at rest: after exercise or a walk the heart rate may be above the resting range
      var atRest = !state.person || state.person.posture === 'Sitting' || state.person.posture === 'Standing';
      try { res = window.TwinPulse.analyze(scan, { weak: cfg.WEAK_READINGS !== false && atRest }); } catch (e) { res = { ok: false, reason: 'error', grade: 'Low' }; }
      if (forced && !res.ok) res.reason = forced;
      // the colour of the three sets of skin the engine put together, frame by frame: this is what is saved
      try { scan.rois = scan.cells && res.cells ? window.TwinPulse.setsFromCells(scan, res.cells) : (scan.rois || {}); } catch (e2) { scan.rois = {}; }
      state.scan = scan; state.res = res; state.cond = cond;
      showResult();
      saveToSheet();
    }, 60);
  }

  // Tips that name the device are worded for a phone or for a computer. The small script at the
  // top of index.html decides which, once, and marks the page; the stylesheet reads the same mark.
  var onComputer = /(^|\s)is-computer(\s|$)/.test(document.documentElement.className);
  var WHY = {
    face_lost: ['Your face left the oval during the scan.', ['Keep your face inside the oval until the scan reaches 100%.',
      onComputer ? 'Tilt the screen so the camera is level with your eyes.' : 'Hold the phone at eye level, or prop it against something.']],
    too_much_movement: ['There was too much movement during the scan.', [
      onComputer ? 'Sit back and keep your hands off the computer during the scan.' : 'Rest your elbows on a table and hold the phone with both hands.',
      'Keep your head still and do not talk during the scan.']],
    too_dark_or_too_bright: ['The light on your face was too low or too strong.', ['Sit facing a window or a lamp.', 'Avoid a bright light or window behind you.']],
    interrupted: ['The camera paused or slowed down during the scan.', ['Close other apps that use the camera.', 'Keep this page open and the screen on until the scan reaches 100%.']],
    no_clear_pulse: ['The pulse signal was not clear enough for a reading that can be trusted.', onComputer
      ? ['Brighter, even light on your face helps the most: sit facing a window or a lamp.', 'Sit back and keep still, hands off the computer.',
         'A phone camera usually picks up the pulse better than a computer camera. If you can, open this link on your phone.']
      : ['Brighter, even light on your face helps the most: face a window or a lamp.', 'Lean the phone against something on a table, or rest your elbows on the table.',
         'Take off glasses and move hair off your forehead.']],
    // no reading, and in the minute that was kept the face went farther from its place than a shift allows
    // (the minute had been started again twice already, or the face was back within half a second)
    moved: ['Your face moved during the scan, so the pulse could not be read.', [
      onComputer ? 'Sit back in the chair and keep your hands off the computer.' : 'Lean the phone against something on a table, or rest your elbows on the table.',
      'Keep your head still and do not talk until the scan reaches 100%.']]
  };
  WHY.too_few_frames = WHY.too_short = WHY.error = WHY.interrupted;
  WHY.no_skin_signal = WHY.too_dark_or_too_bright;

  function ist(d) {
    var parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(d), o = {};
    parts.forEach(function (p) { o[p.type] = p.value; });
    return { date: o.year + '-' + o.month + '-' + o.day, time: o.hour + ':' + o.minute + ':' + o.second };
  }

  function buildReport() {
    var p = state.person, res = state.res, when = ist(new Date(state.startEpoch || Date.now()));
    state.model = Report.build(p, res);
    var sum = state.model.summary;
    // the PDF shows these as a box of label and value; the screen shows the values on one line under the summary
    state.head = [['Name', p.name], ['Date of report', when.date], ['Age', p.age + ' years'], ['Sex', p.sex]];
    if (state.org) state.head.push(['Org code', state.org]);
    state.head.push(['Scan signal', res && res.ok ? (res.grade === 'High' ? 'Good' : res.weak ? 'Weak' : 'Fair') : 'No reading']);
    state.head.push(['In typical range', sum.inRange + ' of ' + sum.counted + ' readings']);
    state.who = [['Name', p.name], ['Age', p.age + ' years'], ['Sex', p.sex], ['Date', when.date]];
  }

  // one line under the summary: how good the scan signal was, and anything that changes how to read the numbers
  function signalNote() {
    var res = state.res, p = state.person, text, tone = '';
    if (!res.ok) { tone = 'is-none'; text = 'No scan reading. The body numbers come from your details.'; }
    else if (res.grade === 'High') text = 'Scan signal: good.';
    else if (res.weak) {
      tone = 'is-weak';
      text = 'Scan signal: weak. For a firmer heart rate, scan again in brighter light, ' + (onComputer ? 'sitting still.' : 'with the phone resting on a table.');
    }
    else { tone = 'is-fair'; text = 'Scan signal: fair. For the most accurate reading, scan again in brighter light, keeping still.'; }
    if (res.ok && (p.posture === 'After exercise' || p.posture === 'After a walk')) text += ' Taken ' + p.posture.toLowerCase() + ', so a higher heart rate is expected.';
    return { tone: tone, text: text };
  }

  function showResult() {
    var res = state.res;
    buildReport();
    show('s-result');
    if (res.ok) {
      $('retry').hidden = true; $('report-wrap').hidden = false;
      Report.render($('report'), state.model, state.who, signalNote());
    } else {
      var far = state.scan && state.scan.meta && state.scan.meta.farthest;
      var why = res.reason === 'no_clear_pulse' && far && far.from_place > Track.STEADY.PLACE ? WHY.moved : (WHY[res.reason] || WHY.no_clear_pulse);
      $('retry').hidden = false; $('report-wrap').hidden = true;
      $('retry-why').textContent = why[0];
      $('retry-tips').innerHTML = why[1].map(function (t) { return '<li>' + t + '</li>'; }).join('');
    }
    $('saved').textContent = '';
    state.diagSending = ''; showDiag('');
  }

  // Test link (?diag in the link): a few facts about the scan under the result, and how far the sending of
  // the full scan is, so the person testing knows when the page can be closed. Members never see this.
  function showDiag(sending) {
    var box = $('diag');
    if (!state.diag || !box) return;
    if (sending) state.diagSending = sending;
    var res = state.res || {}, q = res.quality || {}, meta = (state.scan && state.scan.meta) || {};
    var two = function (v) { return v == null ? 'not known' : String(Math.round(v * 100) / 100); };
    var usualBreathing = state.model && state.model.flat && state.model.flat.est ? state.model.flat.est.breathing : null;
    var rows = [
      ['Full scan', state.noSave ? 'Not sent (saving is switched off)' : (state.diagSending || 'Getting ready to send')],
      ['Frames read', meta.frames != null ? meta.frames + (meta.frames_missed_by_page ? ', ' + meta.frames_missed_by_page + ' missed' : ', none missed') : 'none'],
      ['Time for one frame', meta.read_ms != null ? meta.read_ms + ' ms to read the picture, ' + meta.track_ms + ' ms to follow the face' : 'not known'],
      ['Pulse clearness', res.weak
        ? two(res.whole_range && res.whole_range.margin) + ' over the whole range (1.3 or more is needed); ' + two(q.margin) + ' within the resting range, 45 to 115 bpm (0.3 or more gives a weak reading)'
        : two(q.margin) + ' (1.3 or more is needed)' + (res.resting_range ? '; ' + two(res.resting_range.margin) + ' within the resting range, 45 to 115 bpm (0.3 or more gives a weak reading)' : '')],
      ['Agreement', res.weak && res.whole_range
        ? (res.whole_range.readings_agree || 0) + ' of 3 ways of reading, ' + (res.whole_range.areas_agree || 0) + ' of 3 sets of skin, over the whole range'
        : (q.readings_agree != null ? q.readings_agree : 0) + ' of 3 ways of reading, ' + (q.areas_agree != null ? q.areas_agree : 0) + ' of 3 sets of skin'],
      ['Closest rate found', res.ok ? Math.round(res.heart_rate) + ' bpm, shown as the heart rate' + (res.weak ? ' (weak reading)' : '')
        : (res.hr_unconfirmed != null ? Math.round(res.hr_unconfirmed) + ' bpm, not sure enough to show' : 'none') +
          (res.resting_range && res.resting_range.closest != null ? '; within the resting range ' + Math.round(res.resting_range.closest) + ' bpm, not clear enough for a weak reading either' : '')],
      ['Breathing', (!res.breathing ? 'not worked out (needs a heart rate first)'
        : res.breathing.ok ? Math.round(res.breathing.rate) + ' a minute, from ' + res.breathing.how
        : res.breathing.not_given === 'two rates' ? 'not counted: two different rhythms were found and neither was clearly the stronger'
        : res.breathing.not_given === 'rhythm at half the rate' ? 'not counted: a rhythm at half the rate was nearly as clear (slow breathing, or drift)'
        : res.breathing.unconfirmed != null ? 'not counted: the clearest sign (' + res.breathing.unconfirmed_from + ', ' + Math.round(res.breathing.unconfirmed) + ' a minute) does not stand clear enough of the drift'
        : 'not counted: no steady rhythm seen') +
        (res.ok && res.breathing && !res.breathing.ok && usualBreathing != null ? '. Shown in its place: the usual value for the age, sex and heart rate, ' + usualBreathing + ' a minute, with no verdict' : '')],
      ['Beat timing', !res.ok ? 'not worked out (needs a heart rate first)'
        : res.hrv ? 'close enough: SDNN' + (res.hrv.rmssd_ms != null ? ', RMSSD and pNN50' : '') + ' and the stress index are measured'
        : (q.beat_timing_error_ms != null ? 'each beat timed to ' + (q.beat_timing_error_ms > 150 ? 'more than 150' : 'about ' + Math.round(q.beat_timing_error_ms)) + ' ms' : 'beats could not be timed') + '; measuring the variation needs about 20 ms, so usual values are shown as estimates'],
      ['Camera held still', !meta.camera_hold ? 'not asked for' : meta.camera_hold.kept ? 'yes: ' + meta.camera_hold.asked : 'no' + (meta.camera_hold.note ? ' (' + meta.camera_hold.note + ')' : '')],
      ['Face kept its place', (meta.started_again ? 'the minute was started again ' + (meta.started_again === 1 ? 'once' : meta.started_again + ' times') + ' because the face shifted; ' : '') +
        (meta.farthest ? 'in the minute that was kept it went ' + Math.round(meta.farthest.from_place * 100) + '% of its width from its place at most, ' + Math.round(meta.farthest.from_start * 100) + '% from where it started (a shift of more than 10% starts the minute again, at most twice)' : 'not known')]
    ];
    box.hidden = false;
    box.innerHTML = '<h2>Test link</h2><dl>' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + r[1] + '</dd>'; }).join('') + '</dl>';
  }

  $('b-retry').addEventListener('click', function () { show('s-ready'); openCamera(); });
  $('b-again').addEventListener('click', function () { show('s-ready'); openCamera(); });
  $('b-report-anyway').addEventListener('click', function () {
    $('retry').hidden = true; $('report-wrap').hidden = false;
    Report.render($('report'), state.model, state.who, signalNote());
    window.scrollTo(0, 0);
  });
  $('b-new').addEventListener('click', function () {
    form.reset(); $('h-cm').hidden = false; $('h-ft').hidden = true; $('waist-suffix').textContent = 'in';
    document.querySelector('input[name="posture"][value="Sitting"]').checked = true;
    state.attempt = 0; state.person = null; show('s-details');
  });

  $('b-pdf').addEventListener('click', function () {
    var btn = $('b-pdf'), p = state.person, when = ist(new Date(state.startEpoch || Date.now()));
    btn.disabled = true; btn.textContent = 'Preparing PDF';
    var fileName = 'Twin-face-scan-' + (p.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report') + '-' + when.date + '.pdf';
    Report.pdf(state.model, state.head, fileName).then(function (out) {
      btn.disabled = false; btn.textContent = 'Download PDF report';
      var file = null;
      try { file = new File([out.blob], out.name, { type: 'application/pdf' }); } catch (e) { file = null; }
      // on phones, open the share sheet (WhatsApp, email, save to files); elsewhere, download
      var mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      if (mobile && file && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: 'Twin face scan report' }).catch(function () { download(out); });
      } else download(out);
    }).catch(function () { btn.disabled = false; btn.textContent = 'Download PDF report'; $('saved').textContent = 'The PDF could not be made. Check your connection and try again.'; });
  });
  function download(out) {
    var a = document.createElement('a'), url = URL.createObjectURL(out.blob);
    a.href = url; a.download = out.name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 4000);
  }

  // ------------------------------------------------------------------ saving to the sheet
  function deviceInfo() {
    var ua = navigator.userAgent, d = 'Other device', b = 'Other browser', m;
    if (/iPhone/.test(ua)) d = 'iPhone'; else if (/iPad/.test(ua)) d = 'iPad';
    else if ((m = /Android [\d.]+; ([^;)]+)/.exec(ua))) d = 'Android phone (' + m[1].replace(/ Build.*/, '').trim() + ')';
    else if (/Android/.test(ua)) d = 'Android phone';
    else if (/Windows/.test(ua)) d = 'Windows computer'; else if (/Macintosh/.test(ua)) d = 'Mac'; else if (/Linux/.test(ua)) d = 'Linux computer';
    if ((m = /Edg\/(\d+)/.exec(ua))) b = 'Edge ' + m[1];
    else if ((m = /SamsungBrowser\/(\d+)/.exec(ua))) b = 'Samsung Internet ' + m[1];
    else if ((m = /CriOS\/(\d+)/.exec(ua))) b = 'Chrome ' + m[1];
    else if ((m = /Firefox\/(\d+)/.exec(ua))) b = 'Firefox ' + m[1];
    else if ((m = /Chrome\/(\d+)/.exec(ua))) b = 'Chrome ' + m[1];
    else if ((m = /Version\/([\d.]+).*Safari/.exec(ua))) b = 'Safari ' + m[1];
    return { device: d, browser: b };
  }

  // Skin tone group from the average skin colour seen by the camera (Individual Typology Angle).
  // A camera estimate only: exposure and white balance shift it, so it is for checking groups, not for labelling a person.
  function skinToneGroup(scan) {
    var keys = scan && scan.rois ? Object.keys(scan.rois) : [];
    if (!keys.length) return '';
    var r = 0, g = 0, b = 0, n = 0;
    keys.forEach(function (k) { scan.rois[k].forEach(function (c) { r += c[0]; g += c[1]; b += c[2]; n++; }); });
    if (!n) return '';
    function lin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    var R = lin(r / n), G = lin(g / n), B = lin(b / n);
    var Y = 0.2126 * R + 0.7152 * G + 0.0722 * B, Z = (0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089;
    function f(t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; }
    var L = 116 * f(Y) - 16, bb = 200 * (f(Y) - f(Z));
    var ita = Math.atan2(L - 50, bb) * 180 / Math.PI;
    return ita > 55 ? 'Very light' : ita > 41 ? 'Light' : ita > 28 ? 'Intermediate' : ita > 10 ? 'Tan' : ita > -30 ? 'Brown' : 'Dark';
  }

  // what the engine did with the 36 cells, without the long list of exact weights
  function cellNotes(c) {
    if (!c) return null;
    return { cells: c.cells, used: c.used, left_out: c.left_out, sets: c.sets, brightness: c.brightness, noise: c.noise, weight: c.weight };
  }

  var REASON_WORDS = {
    face_lost: 'Face left the oval', too_much_movement: 'Too much movement', too_dark_or_too_bright: 'Light too low or too strong',
    interrupted: 'Camera paused or slowed', too_few_frames: 'Camera paused or slowed', too_short: 'Camera paused or slowed',
    no_clear_pulse: 'Pulse signal not clear enough', no_skin_signal: 'Skin not seen', error: 'Page error'
  };

  function saveToSheet() {
    var p = state.person, res = state.res, scan = state.scan, m = state.model.flat, cond = state.cond || {}, dev = deviceInfo();
    var when = ist(new Date(state.startEpoch || Date.now())), q = res.quality || {}, tm = res.timing || {}, meta = scan.meta || {};
    var rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    state.scanId = 'TFS-' + when.date.replace(/-/g, '') + '-' + when.time.replace(/:/g, '') + '-' + rand;
    var hr = res.ok ? Math.round(res.heart_rate) : '';
    var pct = function (v) { return v == null ? '' : Math.round(v * 100); };
    var v = {
      scan_id: state.scanId, scan_date: when.date, scan_time: when.time,
      status: res.ok ? 'Reading given' : 'No reading', grade: res.grade || 'Low', reason: res.ok ? '' : (REASON_WORDS[res.reason] || res.reason || ''),
      attempt: state.attempt, org: state.org, posture: p.posture || 'Sitting',
      name: p.name, mobile: p.mobile, email: p.email, member_id: p.member_id, age: p.age, sex: p.sex,
      height_cm: p.height_cm, weight_kg: p.weight_kg, waist_cm: p.waist_cm, consent: 'Yes',
      heart_rate: hr, heart_rate_start: res.ok && res.heart_rate_start != null ? Math.round(res.heart_rate_start) : '',
      heart_rate_end: res.ok && res.heart_rate_end != null ? Math.round(res.heart_rate_end) : '',
      breathing_rate: m.breathing != null ? m.breathing : '',
      sdnn: m.hrv ? m.hrv.sdnn_ms : '', rmssd: m.hrv && m.hrv.rmssd_ms != null ? m.hrv.rmssd_ms : '', pnn50: m.hrv && m.hrv.pnn50_pct != null ? m.hrv.pnn50_pct : '',
      stress_index: m.hrv ? m.hrv.stress_index : '', stress_level: m.hrv ? m.hrv.stress_level : '',
      max_hr: m.heart.max_hr, hr_reserve: m.heart.hr_reserve, target_hr: m.heart.target_hr, heart_use_pct: m.heart.heart_use_pct, vo2_max: m.heart.vo2_max,
      bmi: m.body.bmi, bmi_band: m.body.bmi_band, waist_to_height: m.body.waist_to_height, absi: m.body.absi, body_fat_pct: m.body.body_fat_pct,
      lean_mass_kg: m.body.lean_mass_kg, body_water_l: m.body.body_water_l, body_water_pct: m.body.body_water_pct,
      blood_volume_ml: m.body.blood_volume_ml, ideal_weight_kg: m.body.ideal_weight_kg, resting_energy_kcal: m.body.resting_energy_kcal,
      bp_sys: p.bp_sys, bp_dia: p.bp_dia, map: m.map, spo2: p.spo2, device_pulse: p.device_pulse,
      pulse_gap: res.ok && p.device_pulse != null ? Math.round((res.heart_rate - p.device_pulse) * 10) / 10 : '',
      device: dev.device, browser: dev.browser, camera_label: meta.camera_label, resolution: meta.width ? meta.width + 'x' + meta.height : '',
      fps_reported: meta.fps_reported, fps_measured: tm.measured_fps != null ? Math.round(tm.measured_fps * 10) / 10 : '',
      frames: meta.frames, longest_gap_ms: tm.longest_frame_gap_ms != null ? Math.round(tm.longest_frame_gap_ms) : '',
      scan_seconds: tm.duration_s != null ? Math.round(tm.duration_s * 10) / 10 : '', frame_clock: meta.frame_clock, tracking: meta.tracking,
      light_check: cond.light, face_brightness: res.face_brightness != null ? res.face_brightness : cond.face, background_brightness: cond.bg,
      skin_tone_group: skinToneGroup(scan),
      movement_pct: pct(res.movement_share), usable_pct: pct(res.usable_share),
      strength_db: q.strength_db, margin: q.margin, readings_agree: q.readings_agree, areas_agree: q.areas_agree, beat_gap_bpm: q.beat_gap_bpm,
      beat_timing_error_ms: q.beat_timing_error_ms,
      start_epoch_ms: state.startEpoch, engine: window.TwinPulse.version, page: cfg.PAGE_VERSION,
      // estimates by formula, kept apart from device readings (see calc.js circulation and engine.js oxygenEstimate).
      // They are saved whenever they can be worked out, also next to a device reading, so the two can be compared.
      bp_sys_est: m.est.bp_sys, bp_dia_est: m.est.bp_dia, map_est: m.est.map, stroke_volume_est: m.est.stroke_volume_ml,
      cardiac_output_est: m.est.cardiac_output_l, spo2_est: m.est.spo2,
      breathing_how: res.ok && res.breathing && res.breathing.ok ? res.breathing.how : '',
      // usual heartbeat variation for the person's age, sex and heart rate (calc.js typicalVariation): saved with every
      // reading, next to the measured columns, which stay empty unless the scan itself measured the variation
      sdnn_est: m.est.sdnn, rmssd_est: m.est.rmssd, pnn50_est: m.est.pnn50, stress_index_est: m.est.stress_index,
      // usual breathing rate for the person's age, sex and heart rate (calc.js typicalBreathing): saved with every reading, next to
      // the breathing rate column, which stays empty unless the scan itself counted the breaths
      breathing_est: m.est.breathing
    };
    var item = {
      values: v,
      details: {
        scan_id: state.scanId, ok: res.ok, reason: res.reason, grade: res.grade, quality: res.quality, timing: res.timing, areas: res.areas,
        hr_track: res.hr_track, beat_times_s: res.beat_times_s, beats_clean_share: res.beats_clean_share, hrv: res.hrv, hrv_check: res.hrv_check,
        breathing: res.breathing, spo2_estimate: res.spo2_estimate, hr_unconfirmed: res.hr_unconfirmed, octave_corrected: res.octave_corrected, background_rhythm: res.background_rhythm,
        weak: !!res.weak, whole_range: res.whole_range || null, resting_range: res.resting_range || null,
        face_lost_share: res.face_lost_share, brightness_jump_share: res.brightness_jump_share, capture: meta, cells: cellNotes(res.cells)
      },
      signal: scan.t.length ? Store.packSignal(scan) : '',
      // only when the link has ?diag: the colour of every cell for every frame, so a scan can be studied in full later
      cells: state.diag && scan.t.length && scan.cells ? Store.packCells(scan) : ''
    };
    state.lastItem = item; state.lastValues = v;
    if (!cfg.FORM_ACTION || state.noSave) { state.saveStatus = 'not_sent'; return; }
    var id = state.scanId;
    Store.send(item, function (done, total) {
      if (state.scanId === id) showDiag('Sending, ' + done + ' of ' + total + ' parts. Keep this page open');
    }).then(function (how) {
      if (state.scanId !== id) return;                // a newer scan is on the screen
      state.saveStatus = how;
      $('saved').textContent = how === 'sent' ? 'Your readings have been sent to Twin.' : 'No connection. Your readings will be sent the next time you open this page.';
      showDiag(how === 'sent' ? 'Sent. The page can be closed' : 'No connection. Kept on this device and sent the next time the page is opened');
    });
  }

  // the automated tests open the page with ?nosave so that test scans never reach the sheet
  state.noSave = /[?&]nosave\b/.test(location.search);
  // ?diag in the link: also send the colour of every cell for every frame (about 20 more deliveries a scan)
  state.diag = /[?&]diag\b/.test(location.search);
  if (!state.noSave) Store.flush();
})();
