// Preview image for shared links (Open Graph, 1200×630), English and German:
// a field picture from the app beside the name and what the suite does.
// The images are kept in public/ (og-en.jpg, og-de.jpg); make them again only
// when the look of the app or the texts change:
//
//   npm run build && npx vite preview --port 4173 &
//   node site/og-card.cjs            (needs Playwright with Chromium)

const { chromium } = require('playwright');
const { resolve } = require('path');

const BASE = process.env.PREVIEW_URL || 'http://localhost:4173';
const OUT = resolve(__dirname, '../public');

const LOGO = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' width='60' height='60'><rect width='32' height='32' rx='7' fill='#0f1720' stroke='#2c3a4c' stroke-width='.6'/><path d='M4 25h24' stroke='#d4924f' stroke-width='3'/><path d='M10 21l2-7h8l2 7z' fill='#d4924f'/><path d='M4 10c4 0 4-4 8-4s4 4 8 4 4-4 8-4' stroke='#5fd4ff' stroke-width='2' fill='none'/></svg>`;

const TEXT = {
  en: {
    sub: 'PCB impedance from a<br>2D/3D field solver',
    chips: ['Trace', 'Via', 'Crosstalk', 'Channel'],
    foot: 'Free · runs in your browser · no sign-up',
    zLabel: 'Differential impedance',
  },
  de: {
    sub: 'Leiterplatten-Impedanz<br>aus dem 2D/3D-Feldlöser',
    chips: ['Leiterbahn', 'Via', 'Crosstalk', 'Kanal'],
    foot: 'Kostenlos · läuft im Browser · ohne Anmeldung',
    zLabel: 'Differenzielle Impedanz',
  },
};

const card = (t, field, z) => `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;background:#0a0e14;font-family:Inter,'Segoe UI',system-ui,sans-serif;color:#e6edf3}
.field{position:absolute;top:0;left:345px;height:630px}
.fade{position:absolute;inset:0;background:linear-gradient(90deg,#0a0e14 0%,#0a0e14 44%,rgba(10,14,20,.9) 49%,rgba(10,14,20,.4) 60%,rgba(10,14,20,0) 68%)}
.txt{position:absolute;left:64px;top:62px;width:520px}
.brand{display:flex;align-items:center;gap:18px}
.brand b{font-size:46px;font-weight:750;letter-spacing:-.5px}
.sub{margin-top:34px;font-size:36px;line-height:1.22;font-weight:600}
.chips{display:flex;gap:10px;margin-top:34px;flex-wrap:wrap}
.chips span{font-size:21px;padding:7px 15px;border-radius:999px;border:1.5px solid #2c3a4c;background:rgba(22,31,42,.9);color:#c9d4df}
.foot{position:absolute;left:64px;bottom:48px;font-size:21px;color:#8796a8}
.z{position:absolute;right:40px;top:40px;padding:12px 18px 10px;border-radius:14px;background:rgba(8,12,18,.82);border:1.5px solid rgba(95,212,255,.55)}
.z small{display:block;font-size:15px;color:#8796a8;letter-spacing:.2px}
.z div{font-size:38px;font-weight:700;color:#5fd4ff;line-height:1.15}
.z div i{font-style:normal;font-size:26px;color:#c9d4df;margin-left:6px}
</style></head><body>
<img class="field" src="${field}">
<div class="fade"></div>
<div class="txt">
  <div class="brand">${LOGO}<b>Impedance Studio</b></div>
  <div class="sub">${t.sub}</div>
  <div class="chips">${t.chips.map((c) => `<span>${c}</span>`).join('')}</div>
</div>
<div class="foot">${t.foot}</div>
<div class="z"><small>${t.zLabel}</small><div>${z}<i>Ω</i></div></div>
</body></html>`;

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: 'en-US' });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem('disclaimer-ack', '1');
    } catch {
      /* private mode */
    }
  });
  const app = await ctx.newPage();
  const page = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  for (const l of ['en', 'de']) {
    // the differential pair as the topic page starts it, after the precise result,
    // in the page's language (dimensions as 0.2 or 0,2 mm)
    await app.goto(`${BASE}/${l === 'de' ? 'de/' : ''}differential-pair.html`);
    await app.waitForTimeout(4000);
    // driven differentially (odd mode), as the impedance shown
    await app.evaluate(() => {
      const s = document.querySelector('.mode-select');
      s.value = '0';
      s.dispatchEvent(new Event('change'));
    });
    await app.waitForTimeout(1500);
    await app.addStyleTag({ content: '.view .legend, .view .view-status { display: none !important; }' });
    await app.waitForTimeout(300);
    const bb = await app.locator('.view').boundingBox();
    const shot = await app.screenshot({ clip: { x: bb.x, y: bb.y + 200, width: bb.width, height: 483 } });
    const zs = (await app.locator('.hero-value').innerText()).match(/\d+[.,]\d+/)?.[0];
    if (!zs) throw new Error('no result on the page');
    const field = 'data:image/png;base64,' + shot.toString('base64');
    await page.setContent(card(TEXT[l], field, zs));
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/og-${l}.jpg`, type: 'jpeg', quality: 90 });
    console.log(`public/og-${l}.jpg`, zs, 'Ω');
  }
  await b.close();
})();
