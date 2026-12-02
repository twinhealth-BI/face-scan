/*
 * Does anything stick out sideways? Opens every screen at several phone widths and lists whatever
 * is wider than the screen. The results screen is drawn from made-up readings, the scan screen is
 * shown without a camera (layout only).
 * Usage: node width_check.js <pictures folder> [url]
 */
const { chromium, devices } = require('playwright');
const out = process.argv[2] || '.';
const url = process.argv[3] || 'http://127.0.0.1:8765/index.html?nosave&org=TEST-01';
const widths = [320, 340, 360, 375, 390, 412, 480, 768, 1280];

const person = { name: 'Venkata Subrahmanyam Raghavendra', age: 38, sex: 'Male', height_cm: 168, weight_kg: 73, waist_cm: 86.4, bp_sys: 118, bp_dia: 78, spo2: 96, device_pulse: 71, posture: 'Sitting' };
const full = { ok: true, grade: 'High', heart_rate: 72.3, hrv: { sdnn_ms: 41.2, rmssd_ms: 33.5, pnn50_pct: 12.4, stress_index: 162, stress_level: 'Elevated' }, breathing: { ok: true, rate: 15.2 } };
const partial = { ok: true, grade: 'Medium', heart_rate: 104.2, hrv: null, breathing: { ok: false } };

const probe = () => {
  const vw = document.documentElement.clientWidth;
  const over = [];
  document.querySelectorAll('body *').forEach(el => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height) return;
    // only the part that can be seen counts: a box that cuts off its contents (the camera stage, which
    // shows the video a little enlarged) hides whatever lies outside it
    const r = { left: box.left, right: box.right };
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflowX !== 'visible') { const ar = a.getBoundingClientRect(); r.left = Math.max(r.left, ar.left); r.right = Math.min(r.right, ar.right); }
    }
    if (r.right > vw + 0.5 || r.left < -0.5) over.push((el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && el.className.baseVal === undefined ? '.' + String(el.className).trim().split(/\s+/).join('.') : '')) + ' ' + Math.round(r.left) + '..' + Math.round(r.right));
  });
  return { vw, scroll: document.documentElement.scrollWidth, over: over.slice(0, 6) };
};

(async () => {
  const browser = await chromium.launch();
  let bad = 0;
  for (const w of widths) {
    const ctx = await browser.newContext(w < 700 ? { ...devices['Pixel 7'], viewport: { width: w, height: 780 }, deviceScaleFactor: 2 } : { viewport: { width: w, height: 800 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    const found = [];
    const look = async name => { const p = await page.evaluate(probe); if (p.scroll > p.vw || p.over.length) found.push(name + ': page ' + p.scroll + ' wide on a ' + p.vw + ' screen; ' + p.over.join(' | ')); };

    await look('details');
    await page.click('details.more summary'); await look('details with device readings open');
    await page.check('input[name=height_unit][value=ft]', { force: true }).catch(() => {}); await look('details, height in feet');
    await page.check('input[name=height_unit][value=cm]', { force: true }).catch(() => {});
    await page.fill('#i-name', person.name); await page.fill('#i-mobile', '98765 43210'); await page.fill('#i-email', 'venkata.subrahmanyam.raghavendra@example.com');
    await page.fill('#i-age', '38'); await page.check('input[name=sex][value=Male]', { force: true });
    await page.fill('#i-height-cm', '168'); await page.fill('#i-weight', '73'); await page.fill('#i-waist', '34');
    await page.click('button[type=submit]'); await look('details with the "please fill" messages');      // consent not ticked yet: messages show
    await page.check('#i-consent'); await page.click('button[type=submit]');
    await page.waitForSelector('#s-ready.is-on'); await look('get ready');
    if (w === 320 || w === 360) await page.screenshot({ path: `${out}/width_${w}_ready.png` });

    // scan screen, layout only
    await page.evaluate(() => {
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('is-on'));
      document.getElementById('s-scan').classList.add('is-on');
      document.getElementById('pct').textContent = '100%'; document.getElementById('timer').textContent = '60 s left';
      document.getElementById('hint').textContent = 'Move a little closer so your face fills the oval';
    });
    await look('scan');
    if (w === 320) await page.screenshot({ path: `${out}/width_${w}_scan.png` });

    for (const [tag, res, p] of [['full', full, person], ['partial', partial, Object.assign({}, person, { bp_sys: null, bp_dia: null, spo2: null, sex: 'Female', weight_kg: 118 })]]) {
      await page.evaluate(([res, p]) => {
        const model = TwinReport.build(p, res);
        document.querySelectorAll('.screen').forEach(s => s.classList.remove('is-on'));
        document.getElementById('s-result').classList.add('is-on');
        document.getElementById('retry').hidden = true; document.getElementById('report-wrap').hidden = false;
        TwinReport.render(document.getElementById('report'), model, [['Name', p.name], ['Age', p.age + ' years'], ['Sex', p.sex], ['Date', '2026-12-02']],
          { tone: res.grade === 'High' ? '' : 'is-fair', text: res.grade === 'High' ? 'Scan signal: good.' : 'Scan signal: fair. For the most accurate reading, scan again in brighter light, keeping still.' });
        window.scrollTo(0, 0);
      }, [res, p]);
      for (const id of ['vitals', 'heart', 'stress', 'body']) {
        await page.click('#tab-' + id); await page.waitForTimeout(120);
        await look('results (' + tag + '), ' + id + ' tab');
        if (w === 320 && tag === 'full') await page.screenshot({ path: `${out}/width_${w}_${id}.png`, fullPage: false });
      }
    }
    // the "scan again" screen
    await page.evaluate(() => { document.getElementById('report-wrap').hidden = true; const r = document.getElementById('retry'); r.hidden = false; });
    await look('scan again screen');

    if (found.length || errors.length) bad++;
    console.log((found.length ? 'STICKS OUT' : 'fits      ') + ' at ' + w + ' wide' + (errors.length ? ' | page errors ' + JSON.stringify(errors) : ''));
    found.forEach(f => console.log('      ' + f.slice(0, 300)));
    await ctx.close();
  }
  await browser.close();
  console.log(bad ? bad + ' width(s) with something sticking out' : 'nothing sticks out at any of the ' + widths.length + ' widths');
})();
