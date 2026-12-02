/*
 * Prints the sentences that name the device, as different phones and computers would show them,
 * and takes a picture of the "get ready" screen for each.
 * Usage: node wording_check.js <pictures folder> [url]
 */
const { chromium, devices } = require('playwright');
const out = process.argv[2] || '.';
const url = process.argv[3] || 'http://127.0.0.1:8765/index.html?nosave';

const cases = [
  ['pixel7', 'Android phone (Pixel 7)', { ...devices['Pixel 7'] }, 'phone'],
  ['iphone13', 'iPhone 13', { ...devices['iPhone 13'] }, 'phone'],
  ['galaxy', 'Android phone (Galaxy S9+)', { ...devices['Galaxy S9+'] }, 'phone'],
  // a phone that wrongly reports a mouse (some phones do): the browser name must keep it on phone wording
  ['phone_mouse', 'Android phone that reports a mouse', { viewport: { width: 412, height: 915 }, userAgent: devices['Pixel 7'].userAgent }, 'phone'],
  // a phone asked for the "desktop site": the touch screen must keep it on phone wording
  ['phone_desktop_site', 'Phone showing the desktop site', { ...devices['Pixel 7'], userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' }, 'phone'],
  ['ipad', 'iPad', { ...devices['iPad (gen 7)'] }, 'phone'],
  ['laptop', 'Laptop 1280 x 800', { viewport: { width: 1280, height: 800 } }, 'computer'],
  ['laptop_small', 'Small laptop window 1024 x 640', { viewport: { width: 1024, height: 640 } }, 'computer']
];

(async () => {
  const browser = await chromium.launch();
  let bad = 0;
  for (const [tag, kind, opts, want] of cases) {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.fill('#i-name', 'Asha Raman'); await page.fill('#i-mobile', '98765 43210'); await page.fill('#i-email', 'asha.raman@example.com');
    await page.fill('#i-age', '38'); await page.check('input[name=sex][value=Male]', { force: true });
    await page.fill('#i-height-cm', '168'); await page.fill('#i-weight', '73'); await page.fill('#i-waist', '34');
    const first = await page.evaluate(() => ({
      lead: document.querySelector('.lead').innerText.replace(/\s+/g, ' ').trim(),
      privacy: document.querySelector('.privacy').innerText.replace(/\s+/g, ' ').trim()
    }));
    await page.check('#i-consent'); await page.click('button[type=submit]');
    await page.waitForSelector('#s-ready.is-on');
    const second = await page.evaluate(() => {
      const tip = document.querySelectorAll('.tips li')[2];
      const shown = el => getComputedStyle(el).display !== 'none';
      return {
        mark: /(^|\s)is-computer(\s|$)/.test(document.documentElement.className) ? 'computer' : 'phone',
        tip3: tip.innerText.replace(/\s+/g, ' ').trim(),
        icon: Array.from(tip.querySelectorAll('svg')).filter(shown).map(s => s.getAttribute('class')).join(','),
        allow: document.querySelector('#s-ready .help.center').innerText.replace(/\s+/g, ' ').trim(),
        phonePieces: Array.from(document.querySelectorAll('.for-phone')).filter(shown).length,
        computerPieces: Array.from(document.querySelectorAll('.for-computer')).filter(shown).length,
        sideScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth
      };
    });
    await page.screenshot({ path: `${out}/wording_${tag}.png` });      // the view only: a full-page picture resets the emulated touch screen
    const ok = second.mark === want && (want === 'phone' ? second.computerPieces === 0 : second.phonePieces === 0) && !second.sideScroll && !errors.length;
    if (!ok) bad++;
    console.log((ok ? 'ok   ' : 'WRONG') + ' ' + kind + ' -> ' + second.mark + ' wording (expected ' + want + ')');
    console.log('      ' + first.lead.slice(0, 44) + '... | ' + first.privacy);
    console.log('      ' + second.tip3 + ' | icon ' + second.icon + ' | ' + second.allow.slice(-12) + (second.sideScroll ? ' | SIDEWAYS SCROLL' : '') + (errors.length ? ' | page errors ' + JSON.stringify(errors) : ''));
    await ctx.close();
  }
  await browser.close();
  console.log(bad ? bad + ' case(s) wrong' : 'all ' + cases.length + ' cases right');
  process.exit(bad ? 1 : 0);
})();
