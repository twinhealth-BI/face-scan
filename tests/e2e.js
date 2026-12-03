/*
 * Whole-page test with a simulated camera.
 * Chromium plays a synthetic scan file as the camera. The test fills the details form, runs the
 * 60-second scan and compares the heart rate on the results screen with the known answer.
 * Nothing reaches the real sheet: what the page tries to send is caught here and checked instead
 * (how many deliveries, and that each one is within the size the form accepts).
 *
 * Usage: [NO_DEVICE=1] node tests/e2e.js <camera file .y4m> <expected bpm> <pictures folder> [phone|laptop] [label] [url]
 */
const { chromium, devices } = require('playwright');
const [, , camFile, expected, shots, kind = 'phone', label = 'run', baseUrl = 'http://127.0.0.1:8765/index.html?org=TEST-01'] = process.argv;

(async () => {
  const browser = await chromium.launch({
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + camFile,
      '--autoplay-policy=no-user-gesture-required']
  });
  const ctx = await browser.newContext(kind === 'phone' ? { ...devices['Pixel 7'] } : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const logs = [], sent = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') logs.push(m.type() + ': ' + m.text().slice(0, 200)); });
  page.on('pageerror', e => logs.push('PAGEERROR ' + e.message));
  await page.route('https://docs.google.com/**', route => { sent.push(route.request().postData() || ''); route.fulfill({ status: 200, body: 'ok' }); });
  await page.goto(baseUrl);
  await page.fill('#i-name', 'Test Member');
  await page.fill('#i-mobile', '98765 43210');
  await page.fill('#i-email', 'test.member@example.com');
  await page.fill('#i-age', '38');
  await page.check('input[name=sex][value=Male]', { force: true });
  await page.fill('#i-height-cm', '168');
  await page.fill('#i-weight', '73');
  await page.fill('#i-waist', '34');
  // device readings are typed in unless NO_DEVICE=1 is set (then blood pressure and oxygen show as estimates)
  if (!process.env.NO_DEVICE) {
    await page.click('details.more summary');
    await page.fill('#i-sys', '114'); await page.fill('#i-dia', '74'); await page.fill('#i-spo2', '97'); await page.fill('#i-dpulse', String(Math.round(parseFloat(expected))));
  }
  await page.check('#i-consent');
  await page.click('button[type=submit]');
  await page.waitForSelector('#s-ready.is-on');
  await page.check('input[name=posture][value="Standing"]', { force: true });
  await page.click('#b-open');
  const t0 = Date.now();
  await page.waitForSelector('#s-scan.is-on', { timeout: 20000 });
  // every change of the message under the camera picture, with its time: for the checks that "Hold still" does
  // not switch on and off, and that the minute starts again when the face shifts
  await page.evaluate(() => {
    window.__hints = []; const h = document.getElementById('hint'), t0 = performance.now(); let last = null;
    new MutationObserver(() => { if (h.textContent !== last) { last = h.textContent; window.__hints.push([Math.round((performance.now() - t0) / 100) / 10, last]); } }).observe(h, { childList: true, characterData: true, subtree: true });
  });
  let started = false;
  for (let i = 0; i < 60 && !started; i++) {
    await page.waitForTimeout(500);
    const st = await page.evaluate(() => ({ live: window.TwinScanState.live ? { hint: window.TwinScanState.live.hint, tracking: window.TwinScanState.live.tracking, size: window.TwinScanState.live.size } : null, pct: document.getElementById('pct').textContent }));
    if (i === 3) { await page.screenshot({ path: `${shots}/${label}_1_position.png` }); console.log('lining up:', JSON.stringify(st)); }
    if (st.pct) { started = true; console.log('scan started after', ((Date.now() - t0) / 1000).toFixed(1), 's', JSON.stringify(st.live)); }
  }
  if (!started) { await page.screenshot({ path: `${shots}/${label}_stuck.png` }); console.log('scan never started', JSON.stringify(logs)); await browser.close(); process.exit(2); }
  await page.waitForTimeout(15000);
  await page.screenshot({ path: `${shots}/${label}_2_scanning.png` });
  await page.waitForSelector('#s-result.is-on', { timeout: 280000 });      // up to three minutes when the minute is started again twice
  // wait until the page has finished sending (with &diag in the address that is about 20 more deliveries)
  await page.waitForFunction(() => !!window.TwinScanState.saveStatus, null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(500);
  const out = await page.evaluate(() => {
    const s = window.TwinScanState, r = s.res;
    return { ok: r.ok, grade: r.grade, reason: r.reason, hr: r.heart_rate, unconfirmed: r.hr_unconfirmed, quality: r.quality, timing: r.timing, hrv: r.hrv, check: r.hrv_check, breathing: r.breathing,
      meta: s.scan.meta, values: s.lastValues, saved: document.getElementById('saved').textContent, status: s.saveStatus, summary: s.model.summary,
      oxygen: r.spo2_estimate, estimates: s.model.flat.est,
      shown: Array.from(document.querySelectorAll('#report .card')).map(c => c.querySelector('h3').textContent + ': ' + (c.querySelector('.none') ? 'not available' : Array.from(c.querySelectorAll('.num')).map(n => n.textContent).join('/') + (c.querySelector('.is-est') ? ' (calculated)' : '') + (c.querySelector('.reading .band') ? ' [' + c.querySelector('.reading .band').textContent + ']' : ''))),
      sizes: window.TwinStore.deliveries(s.lastItem).map(d => window.TwinStore.encode(d).length), signalChars: s.lastItem.signal.length,
      // what the "Hold still" rule of version 2.2 would have done on this scan: the speed between two single frames, over 0.2 face widths a second
      oldRule: (() => { const t = s.scan.t, p = s.scan.pos; let over = 0, n = 0, on = false, sw = 0, nextLook = 0;
        for (let i = 1; i < t.length; i++) { const dt = (t[i] - t[i - 1]) / 1000; if (!(dt > 0)) continue; const v = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) / p[i][2] / dt; n++; if (v > 0.2) over++;
          if (t[i] >= nextLook) { nextLook = t[i] + 100; if ((v > 0.2) !== on) { on = !on; sw++; } } }
        return { framesOver: n ? Math.round(1000 * over / n) / 10 : 0, switches: sw }; })(),
      // what the light message of version 2.2 would have done during this minute ("Your face is in shade. Turn to face a
      // window or a lamp"): background more than 1.7 times as bright as the cheeks, and the cheeks under 100
      oldLight: (() => { const sc = s.scan, c = sc.cells; if (!c) return null; const nc = c.count; let on = false, times = 0, onLooks = 0, looks = 0, next = 0;
        for (let i = 0; i < sc.t.length; i++) { if (sc.t[i] < next) continue; next = sc.t[i] + 100; let r = 0, g = 0, b = 0, n = 0;
          for (let k = 12; k < 24; k++) if (c.ok[i * nc + k]) { r += c.data[(i * nc + k) * 3]; g += c.data[(i * nc + k) * 3 + 1]; b += c.data[(i * nc + k) * 3 + 2]; n++; }
          if (!n) continue; const face = (0.299 * r + 0.587 * g + 0.114 * b) / n, bg = 0.299 * sc.bg[i][0] + 0.587 * sc.bg[i][1] + 0.114 * sc.bg[i][2];
          const now = bg > 1.7 * face && face < 100; looks++; if (now) onLooks++; if (now && !on) times++; on = now; }
        return { times, share: looks ? Math.round(100 * onLooks / looks) : 0 }; })(),
      hints: window.__hints || [], why: document.getElementById('retry').hidden ? '' : document.getElementById('retry-why').textContent + ' | ' + Array.from(document.querySelectorAll('#retry-tips li')).map(l => l.textContent).join(' / '),
      looks: { weak: !!r.weak, whole_range: r.whole_range || null, resting_range: r.resting_range || null },
      saidAfter: document.getElementById('saved').textContent };
  });
  await page.screenshot({ path: `${shots}/${label}_3_result.png`, fullPage: true });
  const err = out.ok ? Math.abs(out.hr - parseFloat(expected)) : NaN;
  console.log(`RESULT ${label}: ok=${out.ok} grade=${out.grade} reason=${out.reason || '-'} heart_rate=${out.hr} expected=${expected} error=${isNaN(err) ? '-' : err.toFixed(1)} unconfirmed=${out.unconfirmed || '-'}`);
  console.log('  quality', JSON.stringify(out.quality));
  console.log('  timing', JSON.stringify(out.timing));
  console.log('  capture', JSON.stringify(out.meta));
  console.log('  variation shown', JSON.stringify(out.hrv), '| worked out', JSON.stringify(out.check));
  console.log('  breathing', JSON.stringify(out.breathing));
  console.log('  oxygen estimate', JSON.stringify(out.oxygen), '| formula estimates', JSON.stringify(out.estimates));
  console.log('  cards on screen:', out.shown.join(' | '));
  console.log('  summary', JSON.stringify(out.summary), '| posture', out.values.posture, '| values sent', Object.keys(out.values).length);
  console.log('  sending: page says "' + out.saved + '" (' + out.status + '); deliveries caught', sent.length, 'sizes', sent.map(b => b.length).join(', '), '| planned sizes', out.sizes.join(', '), '| signal characters', out.signalChars);
  if (sent.length) { const first = new URLSearchParams(sent[0]); const rec = JSON.parse(first.get('entry.1263414640')); console.log('  first delivery: kind', rec.kind, 'scan', rec.values.scan_id, 'heart rate', rec.values.heart_rate, 'details chars', (first.get('entry.1546343863') || '').length);
    const det = JSON.parse(first.get('entry.1546343863') || '{}'); console.log('  details hold:', Object.keys(det).map(k => k + ' ' + JSON.stringify(det[k]).length).join(', ')); }
  const holds = out.hints.filter(h => h[1] === 'Hold still').length, again = out.hints.filter(h => /starts again/.test(h[1]));
  console.log('  messages under the picture:', out.hints.length, 'changes | "Hold still" came on', holds, 'times | minute started again', out.meta.started_again, 'times' + (again.length ? ' (at ' + again.map(h => h[0] + ' s').join(', ') + ' after the camera opened)' : '') + ' | farthest', JSON.stringify(out.meta.farthest));
  console.log('  messages:', out.hints.map(h => h[0] + ' ' + h[1]).join(' > '));
  console.log('  the rule of version 2.2 on the same scan: single frames over 0.2 in', out.oldRule.framesOver + '% of frames; its message would have switched', out.oldRule.switches, 'times');
  if (out.oldLight) console.log('  the light message of version 2.2 on the same scan: would have come on', out.oldLight.times, 'times, and been on for', out.oldLight.share + '% of the minute | light messages shown now:', out.hints.filter(h => /shade|Too dark|Too bright/.test(h[1]) && h[0] > 7).length);
  if (out.why) console.log('  no reading, the page says:', out.why);
  console.log('  second look (weak readings):', JSON.stringify(out.looks), '| line under the result after sending: "' + out.saidAfter + '"');
  if (logs.length) console.log('  page messages:', JSON.stringify(logs.slice(0, 8)));
  await browser.close();
})();
