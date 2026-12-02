/*
 * Twin face scan - sending a scan to the Google Sheet
 *
 * The page sends each scan through a Google Form that members never see (settings in config.js).
 * A row appears in the sheet a few seconds after the scan.
 *
 * The form takes about 32,000 characters at a time, so one scan travels as several deliveries:
 *   1. the scan record: every value of the "Scans" row, by key, plus the reading details
 *   2. the colour signal of the scan (see packSignal), cut into pieces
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
   * then forehead R G B, cheek 1 R G B, cheek 2 R G B, background R G B (each value x 256, 2 bytes),
   * then face x, face y, face width in pixels x 16 (2 bytes each). Written as base64 (URL-safe).
   * Text before the data: "v1;frames=N;step=K;" (K = 1 keeps every frame, 2 every second frame, ...)
   * so a reader knows how to unpack it.
   */
  function packSignal(scan) {
    var total = scan.t.length, step = Math.max(1, Math.ceil(total / 2000)), idx = [], i, o;
    for (i = 0; i < total; i += step) idx.push(i);
    var n = idx.length, buf = new Uint8Array(n * 32), dv = new DataView(buf.buffer);
    function u16(v) { return Math.max(0, Math.min(65535, Math.round(v))); }
    for (i = 0; i < n; i++) {
      var k = idx[i];
      o = i * 32;
      dv.setUint16(o, u16((i ? scan.t[k] - scan.t[idx[i - 1]] : 0) * 10)); o += 2;
      [scan.rois.fh[k], scan.rois.cl[k], scan.rois.cr[k], scan.bg[k]].forEach(function (c) {
        dv.setUint16(o, u16(c[0] * 256)); dv.setUint16(o + 2, u16(c[1] * 256)); dv.setUint16(o + 4, u16(c[2] * 256)); o += 6;
      });
      dv.setUint16(o, u16(scan.pos[k][0] * 16)); dv.setUint16(o + 2, u16(scan.pos[k][1] * 16)); dv.setUint16(o + 4, u16(scan.pos[k][2] * 16));
    }
    var bin = '', chunk = 0x8000;
    for (i = 0; i < buf.length; i += chunk) bin += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
    return 'v1;frames=' + n + ';step=' + step + ';' + btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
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
   * item = { values: {key: value, ...}, details: {...} or null, signal: 'v1;...' or '' }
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
  function sendList(list) {
    var i = 0;
    function next() {
      if (i >= list.length) return Promise.resolve([]);
      return post(list[i]).catch(function () { return wait(1500).then(function () { return post(list[i]); }); })
        .then(function () { i++; return next(); }, function () { return list.slice(i); });
    }
    return next();
  }

  function pending() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
  function savePending(list) {
    // keep at most 40 deliveries (about ten scans); the oldest are let go first
    try { localStorage.setItem(KEY, JSON.stringify(list.slice(-40))); } catch (e) { try { localStorage.setItem(KEY, JSON.stringify(list.slice(-8))); } catch (e2) { /* storage full or blocked */ } }
  }

  // Send one scan. Resolves to 'sent', or 'kept' when something had to be kept on the phone for a later try.
  function send(item) {
    return sendList(deliveries(item)).then(function (left) {
      if (!left.length) return 'sent';
      savePending(pending().concat(left));
      return 'kept';
    });
  }

  // Try again for deliveries kept from an earlier visit.
  function flush() {
    var list = pending();
    if (!list.length || !cfg.FORM_ACTION) return Promise.resolve();
    savePending([]);
    return sendList(list).then(function (left) { if (left.length) savePending(left.concat(pending())); });
  }

  return { send: send, flush: flush, deliveries: deliveries, encode: encode, packSignal: packSignal, clean: clean };
})();
