#!/usr/bin/env node
// Murphy (function check): uses thehatch.no like a visitor on a phone and
// checks content rules, links, images and the main flows.
//
// Usage: node tools/funksjonspoliti.js [outdir] [--bare=word]
// Default outdir: .funksjonspoliti/<date>/  (ignored by Git). Exits 1 on failure.
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { ROOT, PAGES, MOBILE, startServer, blockNetwork, today } = require('./lib/nettsted');

const args = process.argv.slice(2);
const only = (args.find((a) => a.startsWith('--bare=')) || '').slice(7).toLowerCase();
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) || path.join(ROOT, '.funksjonspoliti', today()));
fs.mkdirSync(outDir, { recursive: true });

const FIXED_NOW = new Date('2027-03-01T10:00:00+01:00'); // Locks the clock so results do not change over time.
const BETA_DATE = /20\.(&nbsp;|\s| )mai/;
const html = Object.fromEntries(PAGES.map((p) => [p.file, fs.readFileSync(path.join(ROOT, p.file), 'utf8')]));
const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ');

const tests = [];
const test = (group, name, fn) => tests.push({ group, name, fn });
function expect(ok, message) { if (!ok) throw new Error(message); }

// 1. Content rules, without a browser (from CLAUDE.md in the app repo and the design profile).
test('Innhold', 'CNAME peker på thehatch.no', () => {
  expect(fs.readFileSync(path.join(ROOT, 'CNAME'), 'utf8').trim() === 'thehatch.no', 'CNAME er ikke thehatch.no');
});
for (const p of PAGES) {
  test('Innhold', `${p.file}: språk, tittel, beskrivelse og viewport`, () => {
    const s = html[p.file];
    expect(/<html lang="nb">/.test(s), 'mangler lang="nb"');
    expect(/<title>[^<]{5,}<\/title>/.test(s), 'mangler tittel');
    expect(/<meta name="description" content="[^"]{10,}">/.test(s), 'mangler meta description');
    expect(/name="viewport" content="width=device-width, initial-scale=1"/.test(s), 'mangler viewport');
  });
  test('Innhold', `${p.file}: alle bilder har alt-attributt`, () => {
    const missing = (html[p.file].match(/<img\b[^>]*>/g) || []).filter((t) => !/\balt="/.test(t));
    expect(!missing.length, `img uten alt: ${missing.join(', ')}`);
  });
  test('Innhold', `${p.file}: bare Streaking Caddis-adresser`, () => {
    const mails = [...html[p.file].matchAll(/[\w.+-]+@[\w-]+\.[\w.]+/g)].map((m) => m[0]);
    const bad = mails.filter((m) => !m.endsWith('@streaking-caddis.no'));
    expect(!bad.length, `andre adresser enn @streaking-caddis.no: ${bad.join(', ')}`);
    expect(!/exsitec|gmail\.com/i.test(html[p.file]), 'nevner Exsitec eller Gmail');
  });
  test('Innhold', `${p.file}: ingen hemmeligheter eller plassholdere`, () => {
    expect(!/AIza[0-9A-Za-z_-]{20,}|service_role|sk-[A-Za-z0-9]{20,}|eyJhbGciOi/.test(html[p.file]), 'ser ut som en nøkkel');
    expect(!/lorem ipsum|TODO|FIXME|\{\{|undefined|NaN/i.test(text(html[p.file])), 'plassholder eller rå verdi i teksten');
  });
  test('Innhold', `${p.file}: værkilden heter MET Norway, aldri Yr`, () => {
    const t = text(html[p.file]);
    expect(!/\bYr\b/.test(t), 'nevner «Yr»');
    if (/vær/i.test(t) && /værvarsel/i.test(t)) expect(/MET Norway/.test(t), 'værvarsel uten «MET Norway»');
  });
}
test('Innhold', 'Betaen starter 20. mai 2027 overalt der den nevnes', () => {
  for (const [file, s] of Object.entries(html)) {
    const t = text(s);
    if (/beta/i.test(t) && /mai/.test(t)) expect(BETA_DATE.test(s), `${file}: betadatoen er ikke 20. mai`);
    expect(!/20(25|26|28)\b.*beta|beta.*20(25|26|28)\b/i.test(t), `${file}: feil år for betaen`);
  }
});

// 2–3. Every page in the browser: loads, no errors, images and links work.
for (const p of PAGES) {
  test('Sider', `${p.name}: laster uten feil på mobil`, async ({ page, base, errors, blocked }) => {
    const res = await page.goto(base + p.path, { waitUntil: 'networkidle' });
    expect(res.status() === (p.status || 200), `status ${res.status()}, forventet ${p.status || 200}`);
    const broken = await page.evaluate(() => [...document.images].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.getAttribute('src')));
    expect(!broken.length, `bilder lastet ikke: ${broken.join(', ')}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow <= 0, `horisontal rulling: ${overflow} px for bredt`);
    const visibleText = await page.evaluate(() => document.body.innerText);
    expect(!/undefined|NaN|\{[a-z_]+\}|null\b/.test(visibleText), 'rå verdi synlig på siden');
    expect(!errors.length, `konsollfeil: ${errors.join(' | ')}`);
    expect(!blocked.length, `prøvde å hente eksterne ressurser: ${blocked.join(', ')}`);
  });
  test('Sider', `${p.name}: alle interne lenker og ankre virker`, async ({ page, base, request }) => {
    await page.goto(base + p.path);
    const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map((a) => ({ href: a.href, raw: a.getAttribute('href') })));
    const bad = [];
    for (const l of links) {
      if (l.raw.startsWith('mailto:')) { if (!/^mailto:post@streaking-caddis\.no(\?subject=[^&]+)?$/.test(l.raw)) bad.push(`${l.raw} (mailto)`); continue; }
      if (!l.href.startsWith(base)) { if (!l.href.startsWith('https://')) bad.push(`${l.raw} (ikke https)`); continue; }
      const url = new URL(l.href);
      const r = await request.get(url.origin + url.pathname);
      if (r.status() !== 200) bad.push(`${l.raw} (${r.status()})`);
      if (url.hash && url.pathname === new URL(page.url()).pathname) {
        const exists = await page.locator(url.hash).count();
        if (!exists) bad.push(`${l.raw} (anker finnes ikke)`);
      }
    }
    expect(!bad.length, `ødelagte lenker: ${bad.join(', ')}`);
  });
}
test('Sider', 'Ikoner og delingsbilde finnes', async ({ base, request }) => {
  for (const f of ['/favicon.png', '/apple-touch-icon.png', '/img/ikon-256.png']) {
    const r = await request.get(base + f);
    expect(r.status() === 200, `${f}: status ${r.status()}`);
  }
  expect(/og:image" content="https:\/\/thehatch\.no\/img\/ikon-256\.png"/.test(html['index.html']), 'og:image peker ikke på thehatch.no');
});

// 4. Main flow for a new visitor: read, find the beta, sign up by e-mail.
test('Flyt', 'Ny besøkende finner betaen fra toppen av forsiden', async ({ page, base }) => {
  await page.goto(base + '/');
  const cta = page.getByRole('link', { name: 'Bli med i betaen' });
  expect(await cta.isVisible(), '«Bli med i betaen» er ikke synlig');
  await cta.click();
  const signup = page.getByRole('link', { name: 'Meld interesse' });
  await signup.waitFor({ state: 'visible' });
  await page.waitForFunction(() => { const r = document.querySelector('#beta a.button').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
  expect((await signup.getAttribute('href')) === 'mailto:post@streaking-caddis.no?subject=Beta%20The%20Hatch', 'feil mailto på «Meld interesse»');
  expect(/over 18 år/.test(await page.locator('#beta').innerText()), 'aldersgrensen 18 år står ikke ved påmeldingen');
});
test('Flyt', 'Navigasjon: Hjelp, Personvern og tilbake til forsiden', async ({ page, base }) => {
  await page.goto(base + '/');
  await page.locator('header').getByRole('link', { name: 'Hjelp' }).click();
  await page.getByRole('heading', { level: 1, name: 'Hjelp og kontakt' }).waitFor();
  await page.locator('header').getByRole('link', { name: 'Personvern' }).click();
  await page.getByRole('heading', { level: 1, name: 'Personvernerklæring' }).waitFor();
  await page.locator('header').getByRole('link', { name: 'The Hatch' }).click();
  await page.getByRole('heading', { level: 1, name: 'Fiskeloggen som husker forholdene' }).waitFor();
});
test('Flyt', 'Ukjent adresse gir 404-side med vei tilbake', async ({ page, base }) => {
  const res = await page.goto(base + '/gammel/side');
  expect(res.status() === 404, `status ${res.status()}`);
  await page.getByRole('link', { name: 'Til forsiden' }).click();
  await page.getByRole('heading', { level: 1, name: 'Fiskeloggen som husker forholdene' }).waitFor();
});

// 5. Privacy and contact rules the app promises.
test('Personvern', 'Personvernerklæringen dekker eksport, sletting, EU/EØS og kontakt', async ({ page, base }) => {
  await page.goto(base + '/personvern.html');
  const t = await page.locator('main').innerText();
  for (const must of ['eksportere', 'slette', 'EU/EØS', 'post@streaking-caddis.no', 'Datatilsynet', '934 490 983']) {
    expect(t.includes(must), `mangler «${must}»`);
  }
  const updated = t.match(/Sist oppdatert (\d{1,2})\. (\w+) (\d{4})/);
  expect(updated, 'mangler «Sist oppdatert»');
});

(async () => {
  const selected = tests.filter((t) => !only || `${t.group} ${t.name}`.toLowerCase().includes(only));
  const { server, base } = await startServer();
  const browser = await chromium.launch();
  const results = [];
  for (const t of selected) {
    const start = Date.now();
    const context = await browser.newContext({ ...MOBILE });
    const blocked = await blockNetwork(context, base);
    const page = await context.newPage();
    await page.clock.setFixedTime(FIXED_NOW);
    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error' && !/404 \(Not Found\)/.test(m.text())) errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    let ok = true; let funn = '';
    try {
      await t.fn({ page, base, errors, blocked, request: context.request });
    } catch (e) {
      ok = false; funn = e.message.split('\n')[0];
      const shot = `feil-${results.length + 1}.png`;
      await page.screenshot({ path: path.join(outDir, shot), fullPage: true }).catch(() => {});
      funn += ` (skjermbilde: ${shot})`;
    }
    results.push({ gruppe: t.group, test: t.name, ok, ms: Date.now() - start, funn });
    await context.close();
    console.log(`${ok ? '✓' : '✗'} ${t.group}: ${t.name}${ok ? '' : ` – ${funn}`}`);
  }
  await browser.close();
  server.close();
  const failed = results.filter((r) => !r.ok).length;
  fs.writeFileSync(path.join(outDir, 'rapport.json'), JSON.stringify({ dato: today(), tester: results.length, feilet: failed, resultater: results }, null, 2));
  const md = [`# Murphy – funksjonstester thehatch.no, ${today()}`, '',
    `**${results.length - failed} av ${results.length} tester grønne.**`, '',
    '| Gruppe | Test | | Tid | Funn |', '|---|---|---|---|---|',
    ...results.map((r) => `| ${r.gruppe} | ${r.test} | ${r.ok ? '✓' : '✗'} | ${r.ms} ms | ${r.funn.replace(/\|/g, '\\|')} |`)];
  fs.writeFileSync(path.join(outDir, 'rapport.md'), md.join('\n') + '\n');
  console.log(`\n${results.length - failed} av ${results.length} tester grønne → ${outDir}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
