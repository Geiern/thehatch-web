#!/usr/bin/env node
// Chanel (design check): takes mobile screenshots of every page and state,
// measures tap targets, text size, contrast, fonts, overflow and console
// errors, and writes rapport.md, rapport.json and kontaktark.png.
//
// Usage: node tools/designpoliti.js [outdir]
// Default outdir: .designpoliti/<date>/  (ignored by Git)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { ROOT, PAGES, MOBILE, startServer, blockNetwork, today } = require('./lib/nettsted');

const MIN_TAP = 44;          // px, from docs/designprofil.md
const MIN_TEXT = 13;         // px
const ALLOWED_FONTS = /system-ui|-apple-system|segoe ui|roboto|helvetica|arial|sans-serif/i;

const outDir = path.resolve(process.argv[2] || path.join(ROOT, '.designpoliti', today()));
fs.mkdirSync(outDir, { recursive: true });

// Each shot: page, context options and an optional action before the shot.
const SHOTS = [];
for (const p of PAGES) {
  SHOTS.push({ page: p, label: `${p.name} – topp`, opts: {} });
  SHOTS.push({ page: p, label: `${p.name} – hele siden`, opts: {}, fullPage: true });
}
SHOTS.push({ page: PAGES[0], label: 'forside – mørk modus', opts: { colorScheme: 'dark' }, fullPage: true });
SHOTS.push({ page: PAGES[0], label: 'forside – redusert bevegelse', opts: { reducedMotion: 'reduce' } });
SHOTS.push({ page: PAGES[0], label: 'forside – liten telefon 320 px', opts: { viewport: { width: 320, height: 640 } }, fullPage: true });
SHOTS.push({ page: PAGES[0], label: 'forside – nettbrett 820 px', opts: { viewport: { width: 820, height: 1180 }, isMobile: false, hasTouch: false } });
SHOTS.push({ page: PAGES[0], label: 'forside – PC 1280 px', opts: { viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false }, fullPage: true });
SHOTS.push({ page: PAGES[0], label: 'forside – betaknappen (hovedvalget)', opts: {}, scrollTo: '.beta' });

// Runs inside the page. Only checks what is visible in the layout.
function measure({ MIN_TAP, MIN_TEXT, ALLOWED }) {
  const allowed = new RegExp(ALLOWED, 'i');
  const parse = (c) => { const m = c.match(/[\d.]+/g); return m ? m.map(Number) : [0, 0, 0, 0]; };
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const label = (el) => (el.innerText || el.getAttribute('aria-label') || el.alt || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50);
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };

  const bgOf = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== 'none') return null; // text on image or gradient: judge on the screenshot
      const c = parse(s.backgroundColor);
      if (c.length < 4 || c[3] === 1) return c.slice(0, 3);
    }
    return [255, 255, 255];
  };

  const tap = [];
  for (const el of document.querySelectorAll('button, a[href], [role=button], [role=switch], [role=radio], [role=checkbox], [role=tab], input, select')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    // Inline links inside running text are exempt (WCAG 2.5.8 inline exception).
    const inline = getComputedStyle(el).display === 'inline' && el.closest('p, li') && !el.closest('nav');
    if (inline) continue;
    if (r.width < MIN_TAP || r.height < MIN_TAP) tap.push({ el: label(el), w: Math.round(r.width), h: Math.round(r.height) });
  }

  const small = [], contrast = [], fonts = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const t = walker.currentNode; const el = t.parentElement;
    if (!t.textContent.trim() || !el || seen.has(el) || !visible(el)) continue;
    seen.add(el);
    const s = getComputedStyle(el);
    const size = parseFloat(s.fontSize); const weight = parseInt(s.fontWeight, 10);
    const family = s.fontFamily.split(',')[0].replace(/["']/g, '').trim();
    fonts.add(family);
    if (size < MIN_TEXT) small.push({ tekst: label(el), px: size });
    const bg = bgOf(el); if (!bg) continue;
    const fg = parse(s.color); if (fg.length >= 4 && fg[3] < 1) continue;
    const large = size >= 24 || (size >= 18.66 && weight >= 700);
    const need = large ? 3 : 4.5; const r = ratio(fg.slice(0, 3), bg);
    if (r < need) contrast.push({ tekst: label(el), ratio: +r.toFixed(2), krav: need, farge: s.color, bakgrunn: `rgb(${bg.join(', ')})` });
  }
  const fontsNotInProfile = [...fonts].filter((f) => !allowed.test(f));
  const overflow = document.documentElement.scrollWidth > window.innerWidth
    ? { scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth } : null;
  const brokenImages = [...document.images].filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.getAttribute('src'));
  return { tap, small, contrast, fontsNotInProfile, overflow, brokenImages };
}

(async () => {
  const { server, base } = await startServer();
  const browser = await chromium.launch();
  const results = [];
  let n = 0;
  for (const shot of SHOTS) {
    n += 1;
    const file = `${String(n).padStart(2, '0')}-${shot.label.replace(/[^a-z0-9æøå]+/gi, '-').replace(/-+$/, '').toLowerCase()}.png`;
    const context = await browser.newContext({ ...MOBILE, deviceScaleFactor: 2, ...shot.opts });
    const blocked = await blockNetwork(context, base);
    const page = await context.newPage();
    const errors = [];
    page.on('console', (m) => {
      // The 404 page itself is expected to answer 404.
      if (m.type() === 'error' && !(shot.page.status === 404 && /404 \(Not Found\)/.test(m.text()))) errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(base + shot.page.path, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    if (shot.scrollTo) await page.locator(shot.scrollTo).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(outDir, file), fullPage: !!shot.fullPage });
    const m = await page.evaluate(measure, { MIN_TAP, MIN_TEXT, ALLOWED: ALLOWED_FONTS.source });
    results.push({ nr: n, fil: file, beskrivelse: shot.label, ...m, konsollfeil: errors, blokkert: blocked });
    await context.close();
  }

  // Contact sheet: all screenshots in a grid.
  const sheet = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const cells = results.map((r) => {
    const b64 = fs.readFileSync(path.join(outDir, r.fil)).toString('base64');
    return `<figure><div><img src="data:image/png;base64,${b64}"></div><figcaption>${r.nr}. ${r.beskrivelse}</figcaption></figure>`;
  }).join('');
  await sheet.setContent(`<style>body{margin:16px;font:14px system-ui;background:#eee;display:grid;grid-template-columns:repeat(5,1fr);gap:16px}
    figure{margin:0;background:#fff;padding:8px;border-radius:8px}div{height:520px;overflow:hidden}img{width:100%}figcaption{margin-top:6px}</style>${cells}`);
  await sheet.screenshot({ path: path.join(outDir, 'kontaktark.png'), fullPage: true });

  await browser.close();
  server.close();

  // Reports.
  const count = (r) => r.tap.length + r.small.length + r.contrast.length + r.fontsNotInProfile.length + (r.overflow ? 1 : 0) + r.brokenImages.length + r.konsollfeil.length;
  const total = results.reduce((s, r) => s + count(r), 0);
  fs.writeFileSync(path.join(outDir, 'rapport.json'), JSON.stringify({ dato: today(), bilder: results.length, avvik: total, resultater: results }, null, 2));
  const lines = [`# Chanel – målinger thehatch.no, ${today()}`, '',
    `${results.length} skjermbilder, ${total} målte avvik. Krav: trykkflater ${MIN_TAP} × ${MIN_TAP} px, tekst minst ${MIN_TEXT} px, WCAG AA-kontrast, fonter fra profilen, ingen horisontal rulling, ingen konsollfeil.`, '',
    '| # | Bilde | Trykkflater | Liten tekst | Kontrast | Fonter | Overløp | Bilder | Konsoll |', '|---|---|---|---|---|---|---|---|---|'];
  for (const r of results) {
    lines.push(`| ${r.nr} | ${r.beskrivelse} | ${r.tap.length || '✓'} | ${r.small.length || '✓'} | ${r.contrast.length || '✓'} | ${r.fontsNotInProfile.length || '✓'} | ${r.overflow ? '✗' : '✓'} | ${r.brokenImages.length || '✓'} | ${r.konsollfeil.length || '✓'} |`);
  }
  for (const r of results.filter(count)) {
    lines.push('', `## ${r.nr}. ${r.beskrivelse}`);
    r.tap.forEach((t) => lines.push(`- Trykkflate «${t.el}»: ${t.w} × ${t.h} px`));
    r.small.forEach((t) => lines.push(`- Liten tekst «${t.tekst}»: ${t.px} px`));
    r.contrast.forEach((t) => lines.push(`- Kontrast «${t.tekst}»: ${t.ratio}:1 (krav ${t.krav}:1), ${t.farge} på ${t.bakgrunn}`));
    r.fontsNotInProfile.forEach((f) => lines.push(`- Font utenfor profilen: ${f}`));
    if (r.overflow) lines.push(`- Horisontalt overløp: ${r.overflow.scrollWidth} px > ${r.overflow.innerWidth} px`);
    r.brokenImages.forEach((s) => lines.push(`- Bilde lastet ikke: ${s}`));
    r.konsollfeil.forEach((e) => lines.push(`- Konsollfeil: ${e}`));
  }
  fs.writeFileSync(path.join(outDir, 'rapport.md'), lines.join('\n') + '\n');
  console.log(`${results.length} bilder, ${total} avvik → ${outDir}`);
})().catch((e) => { console.error(e); process.exit(1); });
