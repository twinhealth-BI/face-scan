/*
 * Takes pictures of the screens that do not need a camera: details, get ready, and the results
 * (drawn from made-up readings), plus the PDF report. For looking at the layout.
 *
 * Usage: node tests/shot_results.js <folder for pictures> [phone|laptop] [url]
 */
const { chromium, devices } = require('playwright');
const fs = require('fs');
const [, , out = '.', kind = 'phone', url = 'http://127.0.0.1:8765/index.html?nosave&org=TEST-01'] = process.argv;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext(kind === 'phone' ? { ...devices['Pixel 7'] } : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.screenshot({ path: `${out}/${kind}_1_details.png`, fullPage: true });
  await page.fill('#i-name', 'Asha Raman'); await page.fill('#i-mobile', '98765 43210'); await page.fill('#i-email', 'asha.raman@example.com');
  await page.fill('#i-age', '38'); await page.check('input[name=sex][value=Male]', { force: true });
  await page.fill('#i-height-cm', '168'); await page.fill('#i-weight', '73'); await page.fill('#i-waist', '34');
  await page.check('#i-consent'); await page.click('button[type=submit]');
  await page.waitForSelector('#s-ready.is-on');
  await page.screenshot({ path: `${out}/${kind}_2_ready.png`, fullPage: true });

  // no device readings: the form has not asked for them since version 2.8
  const person = { name: 'Asha Raman', age: 38, sex: 'Male', height_cm: 168, weight_kg: 73, waist_cm: 86.4, bp_sys: null, bp_dia: null, spo2: null, device_pulse: null, posture: 'Sitting' };
  const full = { ok: true, grade: 'High', heart_rate: 72.3, hrv: { sdnn_ms: 41.2, rmssd_ms: 33.5, pnn50_pct: 12.4, stress_index: 162, stress_level: 'Elevated' }, breathing: { ok: true, rate: 15.2 } };
  const partial = { ok: true, grade: 'Medium', heart_rate: 104.2, hrv: null, breathing: { ok: false } };
  // a scan with nothing typed in from a device: blood pressure, oxygen and breathing show as estimates
  const scanOnly = { ok: true, grade: 'Medium', heart_rate: 84.5, hrv: null, breathing: { ok: true, rate: 21, how: 'face size and brightness' }, spo2_estimate: { ratio: 0.85, value: 96 } };
  const noDevice = Object.assign({}, person, { bp_sys: null, bp_dia: null, spo2: null, device_pulse: null, age: 39 });
  // a weak reading (version 2.6): the pulse too faint for a reading, the heart rate shown with no verdict
  const weakScan = { ok: true, grade: 'Weak', weak: true, heart_rate: 84.8, hrv: null, breathing: { ok: false }, spo2_estimate: { ratio: 0.8, value: 96 } };
  async function draw(res, p, tag) {
    await page.evaluate(([res, p]) => {
      const model = TwinReport.build(p, res);
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('is-on'));
      document.getElementById('s-result').classList.add('is-on');
      // the three steps at the top, marked the way the page marks them on the results screen
      document.querySelectorAll('.steps li').forEach((li, i) => { li.classList.toggle('is-now', i === 2); li.classList.toggle('is-done', i < 2); });
      document.getElementById('retry').hidden = true; document.getElementById('report-wrap').hidden = false;
      TwinReport.render(document.getElementById('report'), model, [['Name', p.name], ['Age', p.age + ' years'], ['Sex', p.sex], ['Date', '2026-12-02']],
        res.grade === 'High' ? { tone: '', text: 'Scan signal: good.' }
          : res.weak ? { tone: 'is-weak', text: 'Scan signal: weak. For a firmer heart rate, scan again in brighter light, with the phone resting on a table.' }
          : { tone: 'is-fair', text: 'Scan signal: fair. For the most accurate reading, scan again in brighter light, keeping still.' });
      window.__model = model;
      window.scrollTo(0, 0);
    }, [res, p]);
    if (!tag) return;
    for (const id of ['vitals', 'heart', 'stress', 'body']) {
      await page.click('#tab-' + id);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${out}/${kind}_3_${tag}_${id}.png`, fullPage: true });
    }
  }
  await draw(full, person, 'full');
  await draw(partial, Object.assign({}, person, { bp_sys: null, bp_dia: null, spo2: null, sex: 'Female', weight_kg: 88 }), 'partial');

  await draw(scanOnly, noDevice, 'estimates');
  await draw(weakScan, noDevice, 'weak');

  // the PDF, as the Download button makes it: once with device readings, once with estimates
  for (const [res, p, file, signal] of [[full, person, 'report.pdf', 'Good'], [scanOnly, noDevice, 'report_estimates.pdf', 'Fair'], [weakScan, noDevice, 'report_weak.pdf', 'Weak']]) {
    await draw(res, p, '');
    const b64 = await page.evaluate(async ([file, signal, age]) => {
      const head = [['Name', 'Asha Raman'], ['Date of report', '2026-12-02'], ['Age', age + ' years'], ['Sex', 'Male'], ['Org code', 'TEST-01'], ['Scan signal', signal],
        ['In typical range', window.__model.summary.inRange + ' of ' + window.__model.summary.counted + ' readings']];
      const made = await TwinReport.pdf(window.__model, head, file);
      const buf = new Uint8Array(await made.blob.arrayBuffer()); let s = ''; for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
      return btoa(s);
    }, [file, signal, p.age]);
    fs.writeFileSync(`${out}/${file}`, Buffer.from(b64, 'base64'));
    console.log(file, 'bytes', Buffer.from(b64, 'base64').length);
  }
  console.log('page errors:', JSON.stringify(errors));
  await browser.close();
})();
