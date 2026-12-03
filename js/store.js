/*
 * Twin face scan - sending a scan to the Google Sheet
 *
 * The page sends each scan through a Google Form that members never see (settings in config.js).
 * A row appears in the sheet a few seconds after the scan.
 *
 * The form takes about 32,000 characters at a time, so one scan travels as several deliveries:
 *   1. the scan record: every value of the "Scans" row, by key, plus the reading details
 *   2. the colour signal of the scan (see packSignal), cut into pieces
 *   3. only when the link has ?diag: the colour of every cell for every frame (see packCells), cut into pieces
 * Each delivery says which scan it belongs to, so the pieces can be joined again in the sheet.
 * The video is never sent. If the phone is offline, what could not be sent is kept on the phone
 * and sent the next time the page is opened.
 */
window.TwinStore = (function () {
  'use strict';
  var KEY = 'twin_face_scan_pending_v2', APP = 'twin-face-scan';
  var cfg = window.TWIN_CONFIG;

  // text typed by a person: no line breaks or tabs, single spaces
  function clean(v) {
    if (v == null) return '';
    return String(v).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /*
   * Colour signal, packed.
   * Per frame, 32 bytes: time since the previous kept frame in tenths of a millisecond (2 bytes),
   * then skin set 1 R G B, skin set 2 R G B, skin set 3 R G B, background R G B (each value x 256, 2 bytes),
   * then face x, face y, face width in pixels x 16 (2 bytes each). Written as base64 (URL-safe).
   * Text before the data: "v2;frames=N;step=K;" (K = 1 keeps every frame, 2 every second frame, ...)
   * so a reader knows how to unpack it. ("v1" had the forehead and the two cheek boxes in place of the three sets.)
   */
  function b64(buf) {
    var bin = '', chunk = 0x8000;
    for (var i = 0; i < buf.length; i += chunk) bin += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function u16(v) { return Math.max(0, Math.min(65535, Math.round(v))); }
  function packSignal(scan) {
    var total = scan.t.length, step = Math.max(1, Math.ceil(total / 2000)), idx = [], i, o;
    for (i = 0; i < total; i += step) idx.push(i);
    var keys = Object.keys(scan.rois || {}).slice(0, 3), zero = [0, 0, 0];
    var n = idx.length, buf = new Uint8Array(n * 32), dv = new DataView(buf.buffer);
    for (i = 0; i < n; i++) {
      var k = idx[i];
      o = i * 32;
      dv.setUint16(o, u16(i ? Math.round(scan.t[k] * 10) - Math.round(scan.t[idx[i - 1]] * 10) : 0)); o += 2;      // rounded so the gaps add up to the true time
      [0, 1, 2].forEach(function (j) {
        var c = keys[j] ? scan.rois[keys[j]][k] : zero;
        dv.setUint16(o, u16(c[0] * 256)); dv.setUint16(o + 2, u16(c[1] * 256)); dv.setUint16(o + 4, u16(c[2] * 256)); o += 6;
      });
      var bgc = scan.bg[k] || zero;
      dv.setUint16(o, u16(bgc[0] * 256)); dv.setUint16(o + 2, u16(bgc[1] * 256)); dv.setUint16(o + 4, u16(bgc[2] * 256)); o += 6;
      dv.setUint16(o, u16(scan.pos[k][0] * 16)); dv.setUint16(o + 2, u16(scan.pos[k][1] * 16)); dv.setUint16(o + 4, u16(scan.pos[k][2] * 16));
    }
    return (scan.cells ? 'v2' : 'v1') + ';frames=' + n + ';step=' + step + ';' + b64(buf);
  }

  /*
   * Every cell for every frame (sent only when the link has ?diag).
   * Per frame: for each of the 36 cells R G B (each value x 256, 2 bytes), then 5 bytes with one bit per
   * cell (1 = the cell was fully inside the picture). Frame times are those of the colour signal above.
   * Text before the data: "c1;cells=36;frames=N;".
   */
  function packCells(scan) {
    var C = scan.cells, nc = C.count, n = scan.t.length, per = nc * 6 + 5, buf = new Uint8Array(n * per), dv = new DataView(buf.buffer);
    for (var i = 0; i < n; i++) {
      var o = i * per;
      for (var c = 0; c < nc; c++) for (var ch = 0; ch < 3; ch++) { dv.setUint16(o, u16(C.data[(i * nc + c) * 3 + ch] * 256)); o += 2; }
      for (c = 0; c < nc; c++) if (C.ok[i * nc + c]) buf[o + (c >> 3)] |= 1 << (c & 7);
    }
    return 'c1;cells=' + nc + ';frames=' + n + ';' + b64(buf);
  }

  // one delivery, as the form receives it
  function encode(d) {
    var body = new URLSearchParams();
    body.append(cfg.ENTRY.record, d.record);
    if (d.details) body.append(cfg.ENTRY.details, d.details);
    if (d.signal) body.append(cfg.ENTRY.signal, d.signal);
    return body.toString();
  }

  /*
   * item = { values: {key: value, ...}, details: {...} or null, signal: 'v2;...' or '', cells: 'c1;...' or '' }
   * Returns the list of deliveries for one scan, each within the size the form accepts.
   */
  function deliveries(item) {
    var limit = cfg.DELIVERY_LIMIT, list = [];
    var first = { record: JSON.stringify({ app: APP, kind: 'scan', page: cfg.PAGE_VERSION, values: item.values }), details: '' };
    if (item.details) {
      // the long lists are dropped first if the details do not fit next to the record
      var d = item.details, tries = [d, drop(d, ['hr_track']), drop(d, ['hr_track', 'beat_times_s']), drop(d, ['hr_track', 'beat_times_s', 'areas'])];
      for (var i = 0; i < tries.length; i++) {
        first.details = JSON.stringify(tries[i]);
        if (encode(first).length <= limit) break;
        first.details = '';
      }
    }
    list.push(first);
    var sig = item.signal || '', id = item.values.scan_id, size = limit - 1000, parts = Math.ceil(sig.length / size);
    for (var p = 0; p < parts; p++) {
      list.push({ record: JSON.stringify({ app: APP, kind: 'signal', scan_id: id, part: p + 1, parts: parts }), signal: sig.slice(p * size, (p + 1) * size) });
    }
    // the cells, when asked for: the same kind of delivery, marked "what: cells"
    var cel = item.cells || '', cparts = Math.ceil(cel.length / size);
    for (p = 0; p < cparts; p++) {
      list.push({ record: JSON.stringify({ app: APP, kind: 'signal', what: 'cells', scan_id: id, part: p + 1, parts: cparts }), signal: cel.slice(p * size, (p + 1) * size) });
    }
    return list;
  }
  function drop(obj, keys) { var out = {}; Object.keys(obj).forEach(function (k) { if (keys.indexOf(k) < 0) out[k] = obj[k]; }); return out; }

  function post(d) {
    if (!cfg.FORM_ACTION) return Promise.reject(new Error('sheet_not_set_up'));
    // The form is on another site, so the browser does not let the page read the reply;
    // a network failure still rejects, which is what the retry below relies on.
    return fetch(cfg.FORM_ACTION, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: encode(d) });
  }
  function wait(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

  // Sends deliveries one after another. Resolves to the ones that could not be sent (empty when all went).
  // onStep(sent so far, total) is called after each one, for a page that wants to show how far it is.
  function sendList(list, onStep) {
    var i = 0;
    function next() {
      if (i >= list.length) return Promise.resolve([]);
      return post(list[i]).catch(function () { return wait(1500).then(function () { return post(list[i]); }); })
        .then(function () { i++; if (onStep) { try { onStep(i, list.length); } catch (e) { /* showing progress must not stop the sending */ } } return next(); },
              function () { return list.slice(i); });
    }
    return next();
  }

  function pending() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
  function savePending(list) {
    // keep at most 40 deliveries (about ten scans, or one with every cell); the oldest are let go first
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(-40))); } catch (e) { try { localStorage.setItem(KEY, JSON.stringify(list.slice(-8))); } catch (e2) { /* storage full or blocked */ } }
  }

  // The deliveries of a scan that is being sent are kept on the device until each one has gone, so a page
  // closed half-way sends the rest the next time it is opened. (Up to version 2.6 the parts not yet sent when
  // the page was closed were lost: on two real scans of 2026-12-03 the colour of every cell arrived only in part.)
  var SENDING = KEY + '_sending';
  function sendingNow() { try { return JSON.parse(localStorage.getItem(SENDING) || '{}'); } catch (e) { return {}; } }
  function keepSending(mark, rest) {
    try {
      var all = sendingNow();
      if (rest && rest.length) all[mark] = rest; else delete all[mark];
      localStorage.setItem(SENDING, JSON.stringify(all));
    } catch (e) { /* storage full or blocked: the scan is still sent, it is only not kept */ }
  }

  // Send one scan. Resolves to 'sent', or 'kept' when something had to be kept on the phone for a later try.
  function send(item, onStep) {
    var list = deliveries(item), mark = String(Date.now()) + '-' + Math.random().toString(36).slice(2, 6);
    keepSending(mark, list);
    return sendList(list, function (done, total) {
      keepSending(mark, list.slice(done));
      if (onStep) onStep(done, total);
    }).then(function (left) {
      keepSending(mark, null);
      if (!left.length) return 'sent';
      savePending(pending().concat(left));
      return 'kept';
    });
  }

  // Try again for deliveries kept from an earlier visit: those of a page closed while it was sending, and those
  // that could not be sent.
  function flush() {
    if (!cfg.FORM_ACTION) return Promise.resolve();
    var half = sendingNow(), list = [];
    Object.keys(half).forEach(function (k) { list = list.concat(half[k]); });
    list = list.concat(pending());
    if (!list.length) return Promise.resolve();
    try { localStorage.removeItem(SENDING); } catch (e) { /* blocked */ }
    savePending([]);
    // kept while they are sent again, the same way as a new scan
    var mark = 'again-' + Date.now();
    keepSending(mark, list);
    return sendList(list, function (done) { keepSending(mark, list.slice(done)); }).then(function (left) {
      keepSending(mark, null);
      if (left.length) savePending(left.concat(pending()));
    });
  }

  return { send: send, flush: flush, deliveries: deliveries, encode: encode, packSignal: packSignal, packCells: packCells, clean: clean };
})();
