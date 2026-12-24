// End-to-end tests (Playwright + Chromium, iPhone viewport).
// Run: cd tools && npm install && npm test
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { serve } from './serve.mjs';

const require = createRequire(join(process.cwd(), 'tools', 'package.json'));
let pw;
try { pw = require('playwright'); } catch { pw = createRequire(new URL('../tools/package.json', import.meta.url)).call(null, 'playwright'); }
const { chromium, devices } = pw;

const server = await serve();
const BASE = `http://127.0.0.1:${server.address().port}/`;
const exe = existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined;
const browser = await chromium.launch({ executablePath: exe });
const iphone = { ...devices['iPhone 13'] };
delete iphone.defaultBrowserType;

// ---- Open Food Facts mock (the real API is called in production) ----
const OFF_PRODUCT = {
  code: '5000000000017', product_name: 'Test Protein Bar', brands: 'TestBrand', serving_size: '60 g', serving_quantity: 60,
  nutriments: { 'energy-kcal_100g': 350, proteins_100g: 33.3, carbohydrates_100g: 30, fat_100g: 10, fiber_100g: 5, salt_100g: 1.0 },
};
async function mockOff(ctx) {
  await ctx.route('https://world.openfoodfacts.org/**', (route) => {
    const u = route.request().url();
    if (u.includes('/api/v2/product/5000000000017')) return route.fulfill({ json: { status: 1, product: OFF_PRODUCT } });
    if (u.includes('/api/v2/product/5000000000012')) return route.fulfill({ json: { status: 1, product: { ...OFF_PRODUCT, code: '5000000000012', product_name: 'Photo Scanned Bar' } } });
    if (u.includes('/api/v2/product/0123456789012')) return route.fulfill({ json: { status: 1, product: { ...OFF_PRODUCT, code: '0123456789012', product_name: 'UPC Oat Bar' } } });
    if (u.includes('/api/v2/product/')) return route.fulfill({ status: 404, json: { status: 0 } });
    if (u.includes('search.pl')) return route.fulfill({ json: { products: [OFF_PRODUCT] } });
    return route.abort();
  });
  // Newer search service: answers for "protein", unreachable otherwise (exercises the fallback).
  await ctx.route('https://search.openfoodfacts.org/**', (route) => {
    const u = route.request().url();
    if (/q=[^&]*protein/i.test(u)) return route.fulfill({ json: { hits: [{ ...OFF_PRODUCT, countries_tags: ['en:united-kingdom'] }] } });
    if (/q=code(:|%3A)5000000000017/i.test(u)) return route.fulfill({ json: { hits: [OFF_PRODUCT] } });
    if (/q=code/i.test(u)) return route.fulfill({ json: { hits: [] } });
    return route.abort();
  });
}

let passed = 0;
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const location = () => page.url();
async function step(name, fn) {
  process.stdout.write(`• ${name} … `);
  await fn();
  passed++;
  console.log('ok');
}

const ctx = await browser.newContext({ ...iphone, acceptDownloads: true });
await ctx.addInitScript(() => { window.__opened = []; window.__fuelOpenURL = (u) => window.__opened.push(u); });
// The checks below were written for Search opening first; the default tab (Quick log) and
// remembering the last tab are tested in their own fresh context.
await ctx.addInitScript(() => { try { if (!localStorage.getItem('pithos-add-tab')) localStorage.setItem('pithos-add-tab', 'search'); } catch { /* about:blank */ } });
await mockOff(ctx);
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) errors.push(m.text()); });

const settle = () => page.waitForTimeout(1100); // let count-up animations finish
const num = async (sel) => Number((await page.locator(sel).first().textContent()).replace(/[^\d.-]/g, ''));
const eaten = () => num('[data-eaten]');
const topSheet = () => page.locator('.sheet.open').last();
// The add-food sheet opens on the tab used last; tests that search switch to Search first.
const toSearch = async () => {
  const t = page.locator('.sheet.open [data-tab="search"]').last();
  if (await t.waitFor({ timeout: 1500 }).then(() => true, () => false)) { await t.click(); await page.waitForTimeout(150); }
};
async function closeTop() { await topSheet().locator('[data-close]').click(); await page.waitForTimeout(450); }

await page.goto(BASE);
await page.waitForSelector('.hero');
await settle();

await step('home screen renders with goal and empty meals', async () => {
  assert.equal(await num('[data-goal]'), 2200);
  assert.equal(await eaten(), 0);
  assert.equal(await page.locator('.meal-title').count(), 4);
  assert.equal(await page.locator('[data-remaining-label]').textContent(), 'Remaining');
});

await step('pre-loaded favourites are seeded', async () => {
  await page.locator('[data-meal="breakfast"] [data-add]').click();
  await topSheet().locator('[data-tab="mine"]').click();
  await page.waitForTimeout(300);
  const names = await topSheet().locator('.item-name').allTextContents();
  for (const n of ['Fage Total 0% Greek yoghurt', 'Impact Whey + Collagen protein powder', "Lizi's protein granola", 'Ground flaxseed', 'Morrisons 100% smooth peanut butter', 'Peanut butter powder', 'Naturya spirulina powder', 'Plenish oat milk', 'Raspberries, raw', 'Blueberries, raw']) {
    assert.ok(names.some((x) => x.includes(n)), `missing favourite ${n}`);
  }
  // one merged My foods tab: starred foods pinned first and marked
  assert.equal(await topSheet().locator('[data-tab="fav"]').count(), 0, 'no separate Favourites tab');
  assert.equal(await topSheet().locator('.result').first().locator('.star-mark').count(), 1);
});

await step('one-tap log a favourite serving (1 scoop = 96 kcal)', async () => {
  const row = topSheet().locator('.result', { hasText: 'Impact Whey' });
  assert.match(await row.textContent(), /1 scoop/);
  await row.locator('[data-quick]').click();
  await page.waitForTimeout(300);
  await closeTop();
  await settle();
  assert.equal(await eaten(), 96);
  const item = page.locator('[data-meal="breakfast"] .item');
  assert.equal(await item.count(), 1);
  assert.match(await item.textContent(), /1 × 1 scoop/);
});

await step('search CoFID/generic food offline-capable and log by grams', async () => {
  await page.locator('[data-meal="breakfast"] [data-add]').click();
  await toSearch(); await topSheet().locator('input[type=search]').fill('raspberries');
  await page.waitForTimeout(300);
  await topSheet().locator('.result', { hasText: 'Raspberries, raw' }).first().click();
  await page.waitForTimeout(450);
  const d = topSheet();
  await d.locator('select[data-unit]').selectOption('unit');
  await d.locator('input.big-input').fill('200');
  assert.match(await d.locator('[data-preview]').textContent(), /50/); // 25 kcal/100g × 2
  await d.locator('[data-save]').click();
  await page.waitForTimeout(450);
  await closeTop();
  await settle();
  assert.equal(await eaten(), 146);
});

await step('branded search via Open Food Facts shows "no data" micros and logs a serving', async () => {
  await page.locator('[data-meal="snacks"] [data-add]').click();
  await toSearch(); await topSheet().locator('input[type=search]').fill('protein bar');
  await topSheet().locator('.result', { hasText: 'Test Protein Bar' }).waitFor({ timeout: 4000 });
  await topSheet().locator('.result', { hasText: 'Test Protein Bar' }).click();
  await page.waitForTimeout(450);
  const d = topSheet();
  assert.match(await d.locator('[data-micro-count]').textContent(), /15 no data/);
  assert.equal(await d.locator('[data-micros] .pill.na').count(), 15);
  assert.match(await d.locator('[data-micros]').textContent(), /Sodium.*240 mg/); // salt 1 g/100 g → 400 mg/100 g × 60 g
  assert.match(await d.locator('[data-micros]').textContent(), /Fibre.*3 g/);
  await d.locator('[data-save]').click(); // default = 1 serving (60 g) = 210 kcal
  await page.waitForTimeout(450);
  await closeTop();
  await settle();
  assert.equal(await eaten(), 356);
});

await step('link branded food to similar CoFID food fills estimates (and updates logged entry)', async () => {
  await page.locator('[data-meal="snacks"] .item').first().click();
  await page.waitForTimeout(450);
  await topSheet().locator('[data-pick]').click();
  await page.waitForTimeout(450);
  await toSearch(); await topSheet().locator('input[type=search]').fill('peanuts');
  await page.waitForTimeout(200);
  await topSheet().locator('.result').first().click();
  await page.waitForTimeout(500);
  const d = topSheet();
  assert.match(await d.locator('[data-link]').textContent(), /estimated from/i);
  assert.ok((await d.locator('[data-micros] .pill.est').count()) >= 13);
  assert.ok((await d.locator('[data-micros] .pill.na').count()) <= 1); // peanuts: iodine unknown
  await closeTop();
});

await step('barcode manual lookup finds product', async () => {
  await page.locator('[data-meal="lunch"] [data-add]').click();
  await topSheet().locator('[data-tab="scan"]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('[data-manual] input').fill('5000000000017');
  await topSheet().locator('[data-manual] button').click();
  await page.waitForTimeout(700);
  assert.equal(await topSheet().locator('h2').textContent(), 'Test Protein Bar');
  await closeTop();
  await topSheet().locator('[data-manual] input').fill('123');
  await topSheet().locator('[data-manual] button').click();
  await page.waitForTimeout(600);
  assert.match(await topSheet().locator('[data-status]').textContent(), /No product found/);
  // 12-digit UPC codes are also tried as EAN-13 with a leading 0
  await topSheet().locator('[data-manual] input').fill('123456789012');
  await topSheet().locator('[data-manual] button').click();
  await page.waitForTimeout(700);
  assert.equal(await topSheet().locator('h2').textContent(), 'UPC Oat Bar');
  await closeTop();
  // product API down: the search service answers instead
  await page.route('https://world.openfoodfacts.org/**', (r) => r.abort());
  await topSheet().locator('[data-manual] input').fill('5000000000017');
  await topSheet().locator('[data-manual] button').click();
  await page.waitForTimeout(800);
  assert.equal(await topSheet().locator('h2').textContent(), 'Test Protein Bar');
  await closeTop();
  await page.unroute('https://world.openfoodfacts.org/**');
  // the photo route is offered alongside the live camera, and reads a real EAN-13 from an image
  assert.equal(await topSheet().locator('[data-photo]').getAttribute('capture'), 'environment');
  const png = await page.evaluate(() => {
    // Draw EAN-13 5000000000012 (quiet zones, guards, L/G/R patterns by first digit).
    const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
    const G = L.map((p) => [...p].map((b) => (b === '0' ? '1' : '0')).reverse().join(''));
    const R = L.map((p) => [...p].map((b) => (b === '0' ? '1' : '0')).join(''));
    const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
    const d = '5000000000012'.split('').map(Number);
    let bits = '101';
    for (let i = 1; i <= 6; i++) bits += (PARITY[d[0]][i - 1] === 'L' ? L : G)[d[i]];
    bits += '01010';
    for (let i = 7; i <= 12; i++) bits += R[d[i]];
    bits += '101';
    const m = 6, c = document.createElement('canvas');
    c.width = (bits.length + 22) * m; c.height = 360;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#000';
    [...bits].forEach((b, i) => { if (b === '1') x.fillRect((i + 11) * m, 40, m, 280); });
    return c.toDataURL('image/png').split(',')[1];
  });
  await topSheet().locator('[data-photo]').setInputFiles({ name: 'barcode.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await topSheet().locator('h2', { hasText: 'Photo Scanned Bar' }).waitFor({ timeout: 8000 });
  await closeTop();
  await closeTop();
});

await step('scan tab starts the live scanner with photo as an option; scanned product: save to My foods, edit values, corrected copy used next time', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  await page.locator('[data-meal="snacks"] [data-add]').click();
  await page.waitForTimeout(300);
  let opened = false;
  const onChooser = () => { opened = true; };
  page.on('filechooser', onChooser);
  await topSheet().locator('[data-tab="scan"]').click();
  await page.waitForTimeout(500);
  assert.equal(opened, false, 'the photo camera does not open by itself');
  assert.equal(await topSheet().locator('.scan-box video').count(), 1, 'live scanner shown');
  const chooser = page.waitForEvent('filechooser', { timeout: 3000 });
  await topSheet().locator('[data-take]').click();
  assert.ok(await chooser, 'Take a photo opens the camera when tapped');
  page.off('filechooser', onChooser);
  await topSheet().locator('[data-manual] input').fill('5000000000012');
  await topSheet().locator('[data-manual] button').click();
  await topSheet().locator('h2', { hasText: 'Photo Scanned Bar' }).waitFor({ timeout: 5000 });
  const d = topSheet();
  assert.match(await d.textContent(), /check them against the pack/);
  // save without logging
  await d.locator('[data-save-mine]').click();
  await page.waitForTimeout(300);
  assert.equal(await d.locator('[data-save-mine]').count(), 0, 'saved');
  // correct the values from the label
  await d.locator('[data-edit-values]').click();
  await page.waitForTimeout(450);
  const f = topSheet();
  await f.locator('[data-n="kcal"]').fill('320');
  await f.locator('[data-save]').click();
  await page.waitForTimeout(450);
  assert.match(await topSheet().locator('[data-preview]').textContent(), /^192/, '320 kcal/100 g × 60 g serving');
  await closeTop();
  // scanning it again uses your corrected copy
  await topSheet().locator('[data-manual] input').fill('5000000000012');
  await topSheet().locator('[data-manual] button').click();
  await page.waitForTimeout(500);
  assert.match(await topSheet().locator('[data-preview]').textContent(), /^192/);
  await closeTop();
  assert.match(await topSheet().locator('[data-status]').textContent(), /your saved copy/);
  // and it's in My foods
  await topSheet().locator('[data-tab="mine"]').click();
  await page.waitForTimeout(300);
  assert.equal(await topSheet().locator('.result', { hasText: 'Photo Scanned Bar' }).count(), 1);
  await closeTop();
});

await step('edit an entry amount updates totals', async () => {
  await page.locator('[data-meal="breakfast"] .item', { hasText: 'Raspberries' }).click();
  await page.waitForTimeout(450);
  await topSheet().locator('input.big-input').fill('100');
  await topSheet().locator('[data-save]').click();
  await page.waitForTimeout(500);
  await settle();
  assert.equal(await eaten(), 331);
});

await step('move entry to another meal', async () => {
  await page.locator('[data-meal="breakfast"] .item', { hasText: 'Raspberries' }).click();
  await page.waitForTimeout(450);
  await topSheet().locator('select[data-meal]').selectOption('dinner');
  await topSheet().locator('[data-save]').click();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-meal="dinner"] .item', { hasText: 'Raspberries' }).count(), 1);
  assert.equal(await page.locator('[data-meal="breakfast"] .item', { hasText: 'Raspberries' }).count(), 0);
});

await step('delete entry with undo', async () => {
  await page.locator('[data-meal="dinner"] .item').click();
  await page.waitForTimeout(450);
  await topSheet().locator('[data-del]').click();
  await page.waitForTimeout(500);
  await settle();
  assert.equal(await eaten(), 306);
  await page.locator('#toast button', { hasText: 'Undo' }).click();
  await settle();
  assert.equal(await eaten(), 331);
  await page.locator('[data-meal="dinner"] .item').click();
  await page.waitForTimeout(450);
  await topSheet().locator('[data-del]').click();
  await settle();
  assert.equal(await eaten(), 306);
});

await step('create custom food from per-serving label values with a serving size', async () => {
  await page.locator('[data-meal="lunch"] [data-add]').click();
  await topSheet().locator('[data-tab="mine"]').click();
  await page.waitForTimeout(300);
  await topSheet().locator('button', { hasText: 'New custom food' }).click();
  await page.waitForTimeout(450);
  const f = topSheet();
  await f.locator('[data-f="name"]').fill('Overnight oats');
  await f.locator('[data-basis]').fill('50');
  await f.locator('[data-n="kcal"]').fill('200');
  await f.locator('[data-n="protein"]').fill('10');
  await f.locator('[data-n="carbs"]').fill('30');
  await f.locator('[data-n="fat"]').fill('4');
  await f.locator('[data-n="fibre"]').fill('3');
  assert.equal(await f.locator('[data-salt]').count(), 0, 'no salt field: sodium is entered in mg');
  await f.locator('[data-n="sodium"]').fill('600'); // mg per 50 g
  await f.locator('[data-add-serv]').click();
  const sv = f.locator('[data-servings] input');
  await sv.nth(0).fill('1 jar');
  await sv.nth(1).fill('250');
  await f.locator('[data-save]').click();
  await page.waitForTimeout(600);
  // detail opens after creation with serving preselected: 250 g = 1000 kcal
  const d = topSheet();
  assert.equal(await d.locator('h2').textContent(), 'Overnight oats');
  assert.match(await d.locator('[data-preview]').textContent(), /1,000/);
  assert.match(await d.locator('[data-micros]').textContent(), /Fibre.*15 g/);
  assert.match(await d.locator('[data-micros]').textContent(), /Sodium.*3,000 mg/);
  await d.locator('[data-save]').click();
  await page.waitForTimeout(450);
  await closeTop();
  await settle();
  assert.equal(await eaten(), 1306);
});

await step('saved meal: create, one-tap log, and tweak amounts before logging', async () => {
  await page.goto(BASE + '#/foods');
  await page.waitForTimeout(400);
  await page.locator('[data-nm]').click();
  await page.waitForTimeout(450);
  const r = topSheet();
  await r.locator('[data-name]').fill('Yoghurt bowl');
  for (const [q, name] of [['fage', 'Fage'], ['granola', "Lizi's"], ['rasp', 'Raspberries']]) {
    await topSheet().locator('[data-add]').click();
    await page.waitForTimeout(450);
    await toSearch(); await topSheet().locator('input[type=search]').fill(q);
    await page.waitForTimeout(250);
    await topSheet().locator('.result', { hasText: name }).first().click();
    await page.waitForTimeout(450);
  }
  const amounts = r.locator('[data-items] input');
  assert.equal(await amounts.count(), 3);
  await amounts.nth(0).fill('200'); // 114 kcal
  await amounts.nth(1).fill('40'); // 176.8 kcal
  await amounts.nth(2).fill('80'); // 20 kcal
  await page.waitForTimeout(300);
  assert.match(await r.locator('[data-total]').textContent(), /311/);
  await r.locator('[data-save]').click();
  await page.waitForTimeout(500);
  await page.locator('[data-t="meals"]').click();
  await page.waitForTimeout(400);
  assert.match(await page.locator('.card .result').first().textContent(), /Yoghurt bowl/);

  await page.goto(BASE + '#/today');
  await page.waitForTimeout(400);
  await page.locator('[data-meal="breakfast"] [data-add]').click();
  await topSheet().locator('[data-tab="meals"]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('.result', { hasText: 'Yoghurt bowl' }).locator('[data-quick]').click();
  await page.waitForTimeout(400);
  // tweak: open, change granola to 60 g
  await topSheet().locator('.result', { hasText: 'Yoghurt bowl' }).click();
  await page.waitForTimeout(450);
  await topSheet().locator('[data-items] input').nth(1).fill('60');
  await topSheet().locator('select[data-meal]').selectOption('snacks');
  await topSheet().locator('[data-log]').click();
  await page.waitForTimeout(450);
  await closeTop();
  await settle();
  const expected = 1306 + 311 + (114 + 265.2 + 20);
  assert.ok(Math.abs((await eaten()) - expected) <= 1, `eaten ${await eaten()} vs ${expected}`);
  assert.equal(await page.locator('[data-meal="breakfast"] .item', { hasText: 'Yoghurt bowl' }).count(), 3);
  assert.equal(await page.locator('[data-meal="snacks"] .item', { hasText: 'Yoghurt bowl' }).count(), 3);
});

await step('water: quick add, custom, undo, animated glass', async () => {
  const wv = () => num('[data-wv]');
  await page.locator('[data-add="250"]').click();
  await page.locator('[data-add="500"]').click();
  await settle();
  assert.equal(await wv(), 0.75);
  await page.locator('[data-custom]').click();
  await page.waitForTimeout(450);
  await topSheet().locator('input').fill('1000');
  await topSheet().locator('[data-ok]').click();
  await settle();
  assert.equal(await wv(), 1.75);
  await page.locator('[data-undo]').click();
  await settle();
  assert.equal(await wv(), 0.75);
  const t = await page.locator('.glass .level').getAttribute('style');
  assert.match(t, /translateY\(86\.8px\)/); // 124 × (1 - 0.75/2.5)
});

await step('date switcher: previous day is independent and editable', async () => {
  await page.locator('[data-prev]').click();
  await settle();
  assert.equal(await eaten(), 0);
  assert.equal(await page.locator('.datesw .label span').textContent(), 'Yesterday');
  await page.locator('[data-meal="dinner"] [data-add]').click();
  await topSheet().locator('[data-tab="mine"]').click();
  await page.waitForTimeout(300);
  await topSheet().locator('.result', { hasText: 'Ground flaxseed' }).locator('[data-quick]').click();
  await page.waitForTimeout(300);
  await closeTop();
  await settle();
  assert.equal(await eaten(), 36); // 3 tsp = 7 g × 5.14
  await page.locator('[data-next]').click();
  await settle();
  assert.ok((await eaten()) > 2000);
  assert.equal(await page.locator('.datesw .label span').textContent(), 'Today');
});

await step('goals: macro grams show calories they add up to; changes apply to home', async () => {
  await page.goto(BASE + '#/settings');
  await page.waitForTimeout(500);
  await page.locator('[data-s="protein"]').fill('180');
  await page.locator('[data-s="protein"]').dispatchEvent('change');
  assert.equal(await page.locator('[data-mk]').textContent(), '2,275 kcal'); // 180*4+220*4+75*9
  assert.match(await page.locator('[data-mdiff]').textContent(), /75 kcal over/);
  await page.locator('[data-usemk]').click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-s="kcal"]').inputValue(), '2275');
  await page.locator('[data-s="water"]').fill('3');
  await page.locator('[data-s="water"]').dispatchEvent('change');
  await page.waitForTimeout(300);
  // Targets and limits live under Settings → Tracked nutrients
  assert.match(await page.locator('[data-trk]').textContent(), /17 of 32 tracked/);
  await page.locator('.trk-link').click();
  await page.waitForTimeout(500);
  assert.match(location(), /#\/tracked$/);
  await page.locator('[data-k="vitD"] [data-target]').fill('15');
  await page.locator('[data-k="vitD"] [data-target]').dispatchEvent('change');
  assert.equal(await page.locator('[data-k="fibre"] [data-target]').inputValue(), '38');
  assert.equal(await page.locator('[data-k="sodium"] [data-upper]').inputValue(), '2300');
  assert.equal(await page.locator('[data-k="sodium"] [data-target]').count(), 0, 'sodium has no target, only a limit');
  await page.locator('[data-k="calcium"] [data-upper]').fill('100');
  await page.locator('[data-k="calcium"] [data-upper]').dispatchEvent('change');
  await page.waitForTimeout(300);
  await page.goto(BASE + '#/today');
  await settle();
  assert.equal(await num('[data-goal]'), 2275);
  assert.equal(await page.locator('[data-macro="protein"] [data-g]').textContent(), '180');
  assert.equal(await page.locator('[data-wg]').textContent(), '3');
});

await step('nutrients date switcher stays put between Today and Yesterday', async () => {
  await page.goto(BASE + '#/nutrients');
  await page.waitForTimeout(500);
  // Day is the default view every time; Weekly average steps a week at a time
  assert.equal(await page.locator('[data-m="day"]').getAttribute('aria-selected'), 'true');
  await page.locator('[data-m="week"]').click();
  await page.waitForTimeout(400);
  assert.match(await page.locator('.topbar .datesw').textContent(), /This week/);
  assert.ok(await page.locator('.topbar [data-next]').isDisabled());
  await page.locator('.topbar [data-prev]').click();
  await page.waitForTimeout(400);
  assert.match(await page.locator('.topbar .datesw').textContent(), /Last week/);
  await page.locator('.topbar [data-next]').click();
  await page.waitForTimeout(400);
  assert.match(await page.locator('.topbar .datesw').textContent(), /This week/);
  // Leaving and coming back opens on Day again
  await page.goto(BASE + '#/today');
  await page.waitForTimeout(300);
  await page.goto(BASE + '#/nutrients');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-m="day"]').getAttribute('aria-selected'), 'true');
  const box = async () => { const b = await page.locator('.topbar .datesw').boundingBox(); return [Math.round(b.y), Math.round(b.x), Math.round(b.width)].join(','); };
  const today = await box();
  await page.locator('.topbar [data-prev]').click();
  await page.waitForTimeout(400);
  assert.match(await page.locator('.topbar .datesw').textContent(), /Yesterday/);
  assert.equal(await box(), today, 'same position and width');
  await page.locator('.topbar [data-next]').click();
  await page.waitForTimeout(400);
});

await step('micronutrients: daily bars flag low nutrients and missing data; weekly average', async () => {
  await page.goto(BASE + '#/nutrients');
  await settle();
  const vitD = page.locator('[data-k="vitD"]');
  assert.match(await vitD.locator('.bar-val').textContent(), /\/ 15 µg/);
  assert.equal(await vitD.locator('[data-pill]').textContent(), 'Low');
  const low = await num('[data-low]');
  assert.ok(low >= 1);
  assert.equal((await num('[data-low]')) + (await num('[data-mid]')) + (await num('[data-ok]')), 17);
  const na = page.locator('[data-k="sodium"]');
  assert.equal(await na.locator('[data-pill]').textContent(), 'Over limit');
  assert.match(await na.locator('.bar-val').textContent(), /\/ max 2,300 mg/);
  assert.match(await na.locator('.fill').getAttribute('class'), /bg-red/);
  // a limit has no "getting there": green right up to the limit, red only once over
  const st = await page.evaluate(async () => {
    const { MICROS, microStatus } = await import('./js/nutrients.js');
    const na = MICROS.find((m) => m.key === 'sodium');
    return [2100, 2300, 2301].map((v) => microStatus(na, v, null, 2300));
  });
  assert.deepEqual(st.map((s) => s.status), ['green', 'green', 'red']);
  assert.equal(st[0].label, '91% of limit');
  const ca = page.locator('[data-k="calcium"]');
  assert.equal(await ca.locator('[data-pill]').textContent(), 'Over upper limit');
  assert.match(await ca.locator('[data-ul]').textContent(), /Above the upper limit of 100 mg/);
  for (const k of ['vitB12', 'iodine', 'selenium', 'ala', 'epadha']) assert.equal(await page.locator(`[data-k="${k}"]`).count(), 1);
  await page.locator('[data-m="week"]').click();
  await settle();
  assert.match(await page.locator('[data-foot]').textContent(), /Average of \d logged days?, Mon [\s\S]* – Sun /);
  assert.equal(await page.locator('[data-k="fibre"] [data-days] i').count(), 7);
  assert.ok(!(await page.locator('[data-k="fibre"] [data-days]').isHidden()));
});

let backupPath;
await step('export JSON backup', async () => {
  await page.goto(BASE + '#/settings');
  await page.waitForTimeout(400);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-export]').click()]);
  const dir = await mkdtemp(join(tmpdir(), 'fuel-'));
  backupPath = join(dir, dl.suggestedFilename());
  await dl.saveAs(backupPath);
  const json = JSON.parse(await readFile(backupPath, 'utf8'));
  assert.equal(json.app, 'macrotracker');
  assert.ok(json.data.entries.length >= 10);
  assert.ok(json.data.water.length === 2);
  assert.ok(json.data.recipes.length === 1);
  assert.ok(json.data.kv.some(([k, v]) => k === 'settings' && v.protein === 180));
});

await step('export food diary CSV: every food by day and meal, with day totals and water', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('[data-diary]').click()]);
  assert.match(dl.suggestedFilename(), /^pithos-food-diary-\d{4}-\d{2}-\d{2}\.csv$/);
  const dir = await mkdtemp(join(tmpdir(), 'fuel-'));
  const path = join(dir, dl.suggestedFilename());
  await dl.saveAs(path);
  const text = (await readFile(path, 'utf8')).replace(/^﻿/, '');
  const lines = text.trim().split('\r\n');
  assert.match(lines[0], /^Date,Meal,Time,Food,Brand,Amount,Calories \(kcal\),Protein \(g\),Carbs \(g\),of which sugars \(g\),Fat \(g\),of which saturates \(g\),.*Vitamin D \(µg\).*,Water \(ml\)$/);
  const json = JSON.parse(await readFile(backupPath, 'utf8'));
  const days = new Set([...json.data.entries.map((e) => e.date), ...json.data.water.map((w) => w.date)]);
  assert.equal(lines.filter((l) => l.split(',')[1] === 'Day total').length, days.size, 'one total per day');
  assert.equal(lines.length - 1 - days.size, json.data.entries.length, 'one row per logged food');
  assert.ok(lines.some((l) => /,Breakfast,/.test(l)) && lines.some((l) => /,Dinner,/.test(l)));
  // today's total row carries the water
  const today = await page.evaluate(async () => (await import('./js/ui.js')).todayKey());
  const total = lines.find((l) => l.startsWith(`${today},Day total`));
  assert.ok(total);
  assert.ok(Number(total.split(',').at(-1)) > 0, 'water on the day total');
});

await step('import JSON backup into a fresh install restores everything', async () => {
  const ctx2 = await browser.newContext({ ...iphone });
  const p2 = await ctx2.newPage();
  await p2.goto(BASE + '#/settings');
  await p2.waitForTimeout(600);
  await p2.locator('[data-file]').setInputFiles(backupPath);
  await p2.waitForTimeout(500);
  await p2.locator('.sheet.open [data-yes]').click();
  await p2.waitForTimeout(600);
  assert.equal(await p2.locator('[data-s="protein"]').inputValue(), '180');
  await p2.goto(BASE + '#/today');
  await p2.waitForTimeout(1300);
  assert.ok(Number((await p2.locator('[data-eaten]').textContent()).replace(/\D/g, '')) > 2000);
  // bad file is rejected without touching data
  const bad = join(tmpdir(), 'bad.json');
  await writeFile(bad, '{"hello":1}');
  await p2.goto(BASE + '#/settings');
  await p2.waitForTimeout(500);
  await p2.locator('[data-file]').setInputFiles(bad);
  await p2.waitForTimeout(400);
  assert.match(await p2.locator('#toast').textContent(), /Not a backup/);
  await ctx2.close();
});

await step('works offline after first load (service worker)', async () => {
  await page.goto(BASE + '#/today');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForTimeout(800);
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('.hero');
  await settle();
  assert.ok((await eaten()) > 2000);
  await page.locator('[data-meal="snacks"] [data-add]').click();
  await toSearch(); await topSheet().locator('input[type=search]').fill('banana');
  await page.waitForTimeout(400);
  assert.ok((await topSheet().locator('.result', { hasText: 'Bananas' }).count()) >= 1, 'generic search offline');
  assert.match(await topSheet().textContent(), /offline/i);
  await topSheet().locator('.result', { hasText: 'Bananas' }).first().click();
  await page.waitForTimeout(450);
  await topSheet().locator('[data-save]').click();
  await page.waitForTimeout(450);
  await closeTop();
  await page.goto(BASE + '#/nutrients');
  await page.waitForSelector('[data-k="vitC"]');
  await ctx.setOffline(false);
});

// Real touch events (like an iPhone), via the Chrome DevTools protocol.
let cdp;
async function swipeLeft(locator, fraction) {
  cdp ||= await ctx.newCDPSession(page);
  await locator.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(150);
  const box = await locator.boundingBox();
  const y = box.y + box.height / 2;
  const x = box.x + box.width - 20;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  const steps = 10;
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - (box.width * fraction * i) / steps, y }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForTimeout(450);
}

await step('swipe left to delete foods and saved meals (with undo)', async () => {
  await page.goto(BASE + '#/foods');
  await page.waitForTimeout(500);
  await page.locator('[data-t="mine"]').click();
  await page.waitForTimeout(300);
  const names = () => page.locator('.card .item-name').allTextContents();
  const before = (await names()).length;
  // Long swipe deletes immediately
  await swipeLeft(page.locator('.swipe', { hasText: 'Spirulina' }), 0.8);
  await page.waitForTimeout(300);
  assert.ok(!(await names()).some((n) => /spirulina/i.test(n)));
  assert.equal((await names()).length, before - 1);
  await page.locator('#toast button', { hasText: 'Undo' }).click();
  await page.waitForTimeout(400);
  assert.ok((await names()).some((n) => /spirulina/i.test(n)), 'undo restores the food');
  // Short swipe reveals Delete; tapping the row closes it without opening the food
  const row = page.locator('.swipe', { hasText: 'Plenish' });
  await swipeLeft(row, 0.3);
  assert.ok(await row.evaluate((w) => w.classList.contains('open')));
  const bb = await row.boundingBox();
  await page.touchscreen.tap(bb.x + bb.width - 30, bb.y + bb.height / 2); // the revealed Delete area
  await page.waitForTimeout(500);
  assert.ok(!(await names()).some((n) => n.includes('Plenish')));
  assert.equal(await page.locator('.sheet.open').count(), 0, 'swiping never opens the food sheet');
  // A plain tap still opens the food
  await page.locator('.card .result', { hasText: 'Ground flaxseed' }).click();
  await page.waitForTimeout(450);
  assert.equal(await topSheet().locator('h2').textContent(), 'Ground flaxseed');
  await closeTop();
  // Saved meals too
  await page.locator('[data-t="meals"]').click();
  await page.waitForTimeout(400);
  await swipeLeft(page.locator('.swipe', { hasText: 'Yoghurt bowl' }), 0.8);
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.card .result', { hasText: 'Yoghurt bowl' }).count(), 0);
  await page.locator('#toast button', { hasText: 'Undo' }).click();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.card .result', { hasText: 'Yoghurt bowl' }).count(), 1);
  // And inside the add-food sheet (My foods tab)
  await page.goto(BASE + '#/today');
  await page.waitForTimeout(400);
  await page.locator('[data-meal="snacks"] [data-add]').click();
  await topSheet().locator('[data-tab="mine"]').click();
  await page.waitForTimeout(400);
  await swipeLeft(topSheet().locator('.swipe', { hasText: 'Overnight oats' }), 0.8);
  await page.waitForTimeout(300);
  assert.equal(await topSheet().locator('.result', { hasText: 'Overnight oats' }).count(), 0);
  await closeTop();
});

await step('Apple Health: sends only new amounts to the Shortcut, undo resends', async () => {
  await page.goto(BASE + '#/today');
  await page.waitForTimeout(500);
  assert.ok(await page.locator('[aria-label="Apple Health"]').isHidden(), 'hidden until enabled');
  await page.goto(BASE + '#/settings');
  await page.waitForTimeout(400);
  await page.locator('[data-henabled]').check();
  await page.waitForTimeout(200);
  await page.locator('[data-hguide]').click();
  await page.waitForTimeout(400);
  assert.match(await topSheet().textContent(), /Log Health Sample/);
  assert.match(await topSheet().textContent(), /Dietary Energy/);
  await closeTop();
  await page.goto(BASE + '#/today');
  await settle();
  const card = page.locator('[aria-label="Apple Health"]');
  assert.ok(await card.isVisible());
  const eatenNow = await eaten();
  await card.locator('[data-hsend]').click();
  await page.waitForTimeout(900);
  const urls = await page.evaluate(() => window.__opened);
  assert.equal(urls.length, 1);
  assert.ok(urls[0].startsWith('shortcuts://run-shortcut?name=Pithos%20to%20Health&input=text&text='));
  const payload = JSON.parse(decodeURIComponent(urls[0].split('&text=')[1]));
  assert.ok(Math.abs(payload.kcal - eatenNow) <= 1, `sent ${payload.kcal} vs eaten ${eatenNow}`);
  assert.equal(payload.water, 750);
  assert.match(payload.date, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  for (const k of ['protein', 'carbs', 'fat', 'sodium', 'potassium', 'vitB12', 'selenium']) assert.equal(typeof payload[k], 'number', k);
  assert.match(await card.locator('[data-hstatus]').textContent(), /Up to date/);
  assert.ok(await card.locator('[data-hsend]').isDisabled());
  // Log more: only the new amount is sent
  await page.locator('[data-add="250"]').click();
  await page.waitForTimeout(500);
  await card.locator('[data-hsend]').click();
  await page.waitForTimeout(900);
  const p2 = JSON.parse(decodeURIComponent((await page.evaluate(() => window.__opened))[1].split('&text=')[1]));
  assert.equal(p2.water, 250);
  assert.equal(p2.kcal, 0);
  // "Didn't arrive" lets the same amount be sent again
  await card.locator('[data-hundo]').click();
  await page.waitForTimeout(400);
  assert.ok(!(await card.locator('[data-hsend]').isDisabled()));
  await card.locator('[data-hsend]').click();
  await page.waitForTimeout(900);
  const p3 = JSON.parse(decodeURIComponent((await page.evaluate(() => window.__opened))[2].split('&text=')[1]));
  assert.equal(p3.water, 250);
});

await step('upgrade from v1: old targets replaced, new nutrients filled into old entries', async () => {
  const c = await browser.newContext({ ...iphone });
  const p = await c.newPage();
  await p.goto(BASE + '#/settings');
  await p.waitForTimeout(800);
  // Simulate data saved by v1: old UK targets, no dataVersion, entry without the new nutrient keys.
  await p.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('macrotracker'); q.onsuccess = () => r(q.result); });
    const put = (store, v, k) => new Promise((r) => { const t = db.transaction(store, 'readwrite'); t.objectStore(store).put(v, k); t.oncomplete = r; });
    const old = { kcal: 2000, protein: 150, carbs: 200, fat: 70, water: 2500, micros: { fibre: 30, potassium: 3500, magnesium: 300, folate: 200, vitC: 40, vitA: 700, vitK: 70, iron: 8.7, zinc: 9.5, calcium: 700, vitD: 10 } };
    await put('kv', old, 'settings');
    await put('kv', 1, 'dataVersion');
    const d = new Date(); const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const per100 = { kcal: 612.5, protein: 20, carbs: 20, fat: 46.88, fibre: null, potassium: null, magnesium: null, folate: null, vitC: null, vitA: null, vitK: null, iron: null, zinc: null, calcium: null, vitD: null };
    await put('entries', { id: 'e-old', date: key, meal: 'lunch', foodId: 'p-pb', name: 'Morrisons 100% smooth peanut butter', unit: 'g', amount: 100, per100, estimated: [], ts: 1 });
    const f = await new Promise((r) => { const q = db.transaction('foods').objectStore('foods').get('p-pb'); q.onsuccess = () => r(q.result); });
    f.per100 = { kcal: 612.5, protein: 20, carbs: 20, fat: 46.88, fibre: null, potassium: null, magnesium: null, folate: null, vitC: null, vitA: null, vitK: null, iron: null, zinc: null, calcium: null, vitD: null };
    await put('foods', f);
    db.close();
  });
  await p.reload();
  await p.waitForTimeout(1200);
  assert.equal(await p.locator('[data-s="kcal"]').inputValue(), '2000', 'calorie goal kept');
  assert.match(await p.locator('[data-trk]').textContent(), /17 of 32 tracked/, 'existing users keep the original 17');
  await p.goto(BASE + '#/tracked');
  await p.waitForTimeout(500);
  assert.equal(await p.locator('[data-k="fibre"] [data-target]').inputValue(), '38');
  assert.equal(await p.locator('[data-k="vitC"] [data-target]').inputValue(), '90');
  assert.equal(await p.locator('[data-k="vitE"] [data-on]').isChecked(), false, 'new nutrients start off');
  await p.goto(BASE + '#/nutrients');
  await p.waitForTimeout(1300);
  // Morrisons 100% PB now has 5 mg sodium/100 g from the label.
  assert.equal(await p.locator('[data-k="sodium"] [data-v]').textContent(), '5');
  assert.ok(Number(await p.locator('[data-k="selenium"] [data-v]').textContent()) > 0, 'selenium estimated for old entry');
  assert.ok(Number((await p.locator('[data-k="potassium"] [data-v]').textContent()).replace(/,/g, '')) > 0, 'old "no data" potassium filled in');
  await c.close();
});

await step('one-off custom food: logged but not saved to My foods (choice remembered)', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  const before = await eaten();
  await page.locator('[data-meal="dinner"] [data-add]').click();
  await toSearch(); await topSheet().locator('input[type=search]').fill('wedding cake');
  await page.waitForTimeout(300);
  await toSearch(); await topSheet().locator('button', { hasText: 'Create custom food' }).click();
  await page.waitForTimeout(450);
  const f = topSheet();
  assert.ok(await f.locator('[data-keep]').isChecked(), 'saves by default');
  await f.locator('[data-keep]').uncheck();
  assert.equal(await f.locator('[data-save]').textContent(), 'Continue to log');
  assert.ok(await f.locator('[data-fav-row]').isHidden());
  assert.equal(await f.locator('[data-f="name"]').inputValue(), 'wedding cake');
  await f.locator('[data-n="kcal"]').fill('400');
  await f.locator('[data-n="protein"]').fill('4');
  await f.locator('[data-save]').click();
  await page.waitForTimeout(500);
  const d = topSheet();
  assert.equal(await d.locator('h2').textContent(), 'wedding cake');
  await d.locator('input.big-input').fill('150');
  await d.locator('[data-save]').click();
  await page.waitForTimeout(450);
  // not in My foods, not in Recent
  await topSheet().locator('[data-tab="mine"]').click();
  await page.waitForTimeout(400);
  assert.equal(await topSheet().locator('.result', { hasText: 'wedding cake' }).count(), 0);
  await closeTop();
  await settle();
  assert.equal(await eaten(), before + 600);
  assert.equal(await page.locator('[data-meal="dinner"] .item', { hasText: 'wedding cake' }).count(), 1);
  // editing the logged one-off still works (uses its own copy of the nutrition)
  await page.locator('[data-meal="dinner"] .item', { hasText: 'wedding cake' }).click();
  await page.waitForTimeout(450);
  await topSheet().locator('input.big-input').fill('100');
  await topSheet().locator('[data-save]').click();
  await settle();
  assert.equal(await eaten(), before + 400);
  // the switch remembers "off" next time; the Foods screen form never shows it
  await page.locator('[data-fab]').click();
  await page.waitForTimeout(450);
  await toSearch(); await topSheet().locator('button', { hasText: 'Create custom food' }).click();
  await page.waitForTimeout(450);
  assert.ok(!(await topSheet().locator('[data-keep]').isChecked()));
  await closeTop();
  await closeTop();
  await page.goto(BASE + '#/foods');
  await page.waitForTimeout(400);
  await page.locator('[data-nf]').click();
  await page.waitForTimeout(450);
  assert.equal(await topSheet().locator('[data-keep]').count(), 0);
  await closeTop();
});

await step('sugars and saturates: entered on custom foods, shown under carbs and fat, flagged over the limit', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  const sub = async (k) => Number((await page.locator(`[data-sub="${k}"] [data-v]`).textContent()).replace(/,/g, ''));
  const [sug0, sat0] = [await sub('sugars'), await sub('satfat')];
  await page.locator('[data-meal="snacks"] [data-add]').click();
  await toSearch(); await topSheet().locator('input[type=search]').fill('fudge');
  await page.waitForTimeout(300);
  await toSearch(); await topSheet().locator('button', { hasText: 'Create custom food' }).click();
  await page.waitForTimeout(450);
  const f = topSheet();
  await f.locator('[data-n="kcal"]').fill('450');
  await f.locator('[data-n="carbs"]').fill('70');
  await f.locator('[data-n="sugars"]').fill('60');
  await f.locator('[data-n="fat"]').fill('18');
  await f.locator('[data-n="satfat"]').fill('12');
  await f.locator('[data-save]').click();
  await page.waitForTimeout(500);
  const d = topSheet();
  await d.locator('input.big-input').fill('200');
  await page.waitForTimeout(150);
  assert.match(await d.locator('[data-preview] [data-sub="sugars"]').textContent(), /sugars 120g/);
  assert.match(await d.locator('[data-preview] [data-sub="satfat"]').textContent(), /sat\. 24g/);
  await d.locator('[data-save]').click();
  await page.waitForTimeout(450);
  await closeTop();
  await settle();
  assert.ok(Math.abs(await sub('sugars') - sug0 - 120) < 0.6, 'sugars added to the carbs card');
  assert.ok(Math.abs(await sub('satfat') - sat0 - 24) < 0.6, 'saturates added to the fat card');
  assert.match(await page.locator('[data-sub="sugars"]').getAttribute('class'), /over/, 'over 90 g flagged');
  assert.match(await page.locator('[data-sub="satfat"]').getAttribute('class'), /over/, 'over 20 g flagged');
  assert.equal(await page.locator('[data-sub="sugars"] [data-g]').textContent(), '90');
});

await step('serving sizes can be added and deleted on a generic food (with undo)', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  await page.locator('[data-meal="lunch"] [data-add]').click();
  await toSearch(); await topSheet().locator('input[type=search]').fill('lentils');
  await page.waitForTimeout(300);
  await topSheet().locator('.result').first().click();
  await page.waitForTimeout(450);
  const d = topSheet();
  assert.ok(await d.locator('[data-edit-servings]').isHidden(), 'nothing to edit yet');
  await d.locator('[data-add-serving]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('[data-l]').fill('1 bowl');
  await topSheet().locator('[data-a]').fill('180');
  await topSheet().locator('[data-ok]').click();
  await page.waitForTimeout(450);
  const detail = topSheet();
  assert.match(await detail.locator('select[data-unit]').textContent(), /1 bowl/);
  await detail.locator('[data-edit-servings]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('[data-rm]').first().click();
  await page.waitForTimeout(450);
  assert.doesNotMatch(await detail.locator('select[data-unit]').textContent(), /1 bowl/, 'serving removed');
  assert.equal(await detail.locator('select[data-unit]').inputValue(), 'unit', 'falls back to grams');
  await page.locator('#toast button').click();
  await page.waitForTimeout(400);
  assert.match(await detail.locator('select[data-unit]').textContent(), /1 bowl/, 'undo restores it');
  // edit the serving in place
  await detail.locator('select[data-unit]').selectOption({ index: 1 });
  await detail.locator('input.big-input').fill('2');
  await detail.locator('[data-edit-servings]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('[data-sl]').fill('1 big bowl');
  await topSheet().locator('[data-sa]').fill('250');
  await topSheet().locator('[data-sa]').blur();
  await page.waitForTimeout(450);
  await closeTop(); // back to the food sheet
  assert.match(await detail.locator('select[data-unit]').textContent(), /1 big bowl \(250g\)/);
  assert.equal(await detail.locator('select[data-unit]').inputValue(), '0', 'still selected after renaming');
  assert.match(await detail.locator('[data-preview]').textContent(), /500/, '2 × 250 g = 500 kcal (lentils ~100 kcal/100 g)');
  await closeTop(); await closeTop();
  await settle();
});

await step('meal page, collapsible meal cards and "same as yesterday"', async () => {
  // log two foods into yesterday's snacks
  await page.goto(BASE + '#/today');
  await settle();
  const [n1, n2, add, copied] = await page.evaluate(async () => {
    const store = await import('./js/store.js'); const ui = await import('./js/ui.js');
    const foods = (await store.getFoods()).filter((f) => f.source !== 'generic').slice(0, 2);
    const y = ui.addDays(ui.todayKey(), -1);
    for (const f of foods) await store.logFood(f, { date: y, meal: 'snacks', amount: 100 });
    const nut = await import('./js/nutrients.js');
    const all = (await store.entriesFor(y)).filter((e) => e.meal === 'snacks');
    window.dispatchEvent(new Event('data-changed'));
    return [foods[0].name, foods[1].name, Math.round(nut.totals(all).kcal.value), all.length];
  });
  await settle();
  const before = await eaten();
  const itemsBefore = await page.locator('[data-meal="snacks"] .item').count();
  // add sheet offers yesterday's snacks and copies them in one tap
  await page.locator('[data-meal="snacks"] [data-add]').click();
  await page.waitForTimeout(500);
  const same = topSheet().locator('.same-y');
  assert.ok((await same.textContent()).includes(`${n1}, ${n2}`));
  await same.locator('[data-copy]').click();
  await page.waitForTimeout(450);
  await closeTop();
  await settle();
  assert.equal(await eaten(), before + add, 'both foods copied at the same amounts');
  assert.equal(await page.locator('[data-meal="snacks"] .item').count(), itemsBefore + copied);
  // collapse hides the list and remembers it
  await page.locator('[data-meal="snacks"] [data-toggle]').click();
  await page.waitForTimeout(450);
  assert.match(await page.locator('[data-meal="snacks"]').getAttribute('class'), /collapsed/);
  assert.match(await page.locator('[data-meal="snacks"] [data-sub]').textContent(), new RegExp(`${itemsBefore + copied} items`));
  await page.reload(); await settle();
  assert.match(await page.locator('[data-meal="snacks"]').getAttribute('class'), /collapsed/, 'remembered');
  // meal page shows the foods and nutrition, and can remove one (with undo)
  await page.locator('[data-meal="snacks"] [data-open]').click();
  await page.waitForTimeout(600);
  assert.equal(await page.locator('.meal-top .title').textContent(), 'Snacks');
  assert.ok(Number((await page.locator('.meal-sum [data-kcal]').textContent()).replace(/,/g, '')) >= add);
  assert.equal(await page.locator('.meal-items .item').count(), itemsBefore + copied);
  assert.match(await page.locator('[data-info]').textContent(), /Protein[\s\S]*of which sugars[\s\S]*of which saturates[\s\S]*Sodium/);
  await page.locator('.meal-items .item').last().locator('[data-del]').click();
  await page.waitForTimeout(450);
  assert.equal(await page.locator('.meal-items .item').count(), itemsBefore + copied - 1);
  await page.locator('#toast button').click();
  await page.waitForTimeout(450);
  assert.equal(await page.locator('.meal-items .item').count(), itemsBefore + copied, 'undo restores it');
  // back to Today
  await page.locator('.meal-top [data-back]').click();
  await settle();
  assert.equal(await eaten(), before + add);
  // tidy: expand again for later steps
  await page.locator('[data-meal="snacks"] [data-toggle]').click();
});

await step('swipe a logged food off a meal on Today (with undo)', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  const before = await eaten();
  const rows = page.locator('[data-meal="snacks"] .swipe');
  const n = await rows.count();
  assert.ok(n > 0);
  const kcal = Number((await rows.last().locator('.item-kcal').textContent()).replace(/[^0-9.]/g, ''));
  await swipeLeft(rows.last(), 0.8);
  await page.waitForTimeout(600);
  await settle();
  assert.equal(await rows.count(), n - 1);
  assert.ok(Math.abs(await eaten() - (before - kcal)) <= 1, 'calories drop by the removed food');
  await page.locator('#toast button').click();
  await settle();
  assert.equal(await rows.count(), n, 'undo puts it back');
  assert.equal(await eaten(), before);
  // calorie arc: green right up to the goal, red only once it's passed
  const goal = await num('[data-goal]');
  const arc = await page.locator('.arc-bar').getAttribute('class');
  assert.match(arc, before > goal ? /c-red/ : /c-green/);
});

await step('goals: macros turn red until balanced to the calorie goal', async () => {
  await page.goto(BASE + '#/settings');
  await settle();
  const saved = await page.evaluate(() => ['kcal', 'protein', 'carbs', 'fat'].map((k) => document.querySelector(`[data-s="${k}"]`).value));
  await page.locator('[data-s="kcal"]').fill('1900');
  await page.locator('[data-s="kcal"]').dispatchEvent('change');
  await page.waitForTimeout(200);
  assert.match(await page.locator('[data-s="carbs"]').getAttribute('class'), /bad/, 'red while unbalanced');
  assert.ok(await page.locator('[data-fix]').isVisible());
  await page.locator('[data-balance]').click();
  await page.waitForTimeout(300);
  const [p, c, f] = await page.evaluate(() => ['protein', 'carbs', 'fat'].map((k) => Number(document.querySelector(`[data-s="${k}"]`).value)));
  assert.equal(p, Number(saved[1]), 'protein kept');
  assert.ok(Math.abs(p * 4 + c * 4 + f * 9 - 1900) < 10, 'adds up to 1900');
  assert.doesNotMatch(await page.locator('[data-s="carbs"]').getAttribute('class'), /bad/);
  assert.ok(await page.locator('[data-fix]').isHidden());
  // restore the earlier goals for the remaining steps
  for (const [i, k] of ['kcal', 'protein', 'carbs', 'fat'].entries()) {
    await page.locator(`[data-s="${k}"]`).fill(saved[i]);
    await page.locator(`[data-s="${k}"]`).dispatchEvent('change');
  }
  await page.waitForTimeout(200);
});

await step('branded search falls back to the classic OFF search, and offers Try again when both are down', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  await page.locator('[data-meal="lunch"] [data-add]').click();
  // one list ranked by relevance, no generic/branded sections
  await toSearch(); await topSheet().locator('input[type=search]').fill('protein bar');
  await topSheet().locator('[data-results] .result', { hasText: 'Test Protein Bar' }).waitFor({ timeout: 5000 });
  assert.equal(await topSheet().locator('[data-list] .list-h').count(), 0, 'no category headings');
  assert.match(await topSheet().locator('[data-results] .result').first().textContent(), /Test Protein Bar/, 'best match first');
  await toSearch(); await topSheet().locator('input[type=search]').fill('raspberries');
  await page.waitForTimeout(300);
  assert.match(await topSheet().locator('[data-results] .result').first().textContent(), /Raspberries, raw/, 'your saved food ranks first');
  // new service unreachable for this query -> classic search.pl answers
  await toSearch(); await topSheet().locator('input[type=search]').fill('test bar');
  await topSheet().locator('.result', { hasText: 'Test Protein Bar' }).waitFor({ timeout: 5000 });
  // both down -> friendly message and a retry button that works once OFF is back
  await page.route('https://world.openfoodfacts.org/**', (r) => r.abort());
  await toSearch(); await topSheet().locator('input[type=search]').fill('granola bar');
  await topSheet().locator('[data-off-retry]').waitFor({ timeout: 5000 });
  assert.match(await topSheet().locator('[data-off]').textContent(), /didn't load/);
  await page.unroute('https://world.openfoodfacts.org/**');
  await topSheet().locator('[data-off-retry]').click();
  await topSheet().locator('[data-results] .result', { hasText: 'Test Protein Bar' }).waitFor({ timeout: 5000 });
  await closeTop();
});

await step('quick log: type several foods and your own values, log them all at once', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  const before = await eaten();
  await page.locator('[data-meal="dinner"] [data-add]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('[data-quicklog]').click();
  await page.waitForTimeout(400);
  const q = topSheet();
  await q.locator('.ql-text').fill('1 scoop impact whey, 200g raspberries\nwrap 450kcal 35p 40c 12f sodium 800mg\nxyzzy');
  await q.locator('.ql-total').waitFor({ timeout: 4000 });
  assert.equal(await q.locator('.ql-row').count(), 4);
  assert.match(await q.locator('.ql-row').nth(0).textContent(), /Impact Whey/);
  assert.match(await q.locator('.ql-row').nth(1).textContent(), /Raspberries/);
  assert.match(await q.locator('.ql-row').nth(2).textContent(), /Wrap[\s\S]*450[\s\S]*Sodium 800mg/);
  assert.match(await q.locator('.ql-row').nth(3).textContent(), /No match for “xyzzy”/);
  // change an amount before logging
  await q.locator('.ql-row').nth(1).locator('.ql-amt input').fill('100');
  await q.locator('.ql-row').nth(1).locator('.ql-amt input').dispatchEvent('change');
  await page.waitForTimeout(500);
  assert.equal(await q.locator('[data-log]').textContent(), 'Log 3 items');
  await q.locator('[data-log]').click();
  await settle();
  assert.equal(await eaten(), before + 96 + 25 + 450, 'whey scoop + 100 g raspberries + typed wrap');
  const wrap = await page.evaluate(async () => {
    const store = await import('./js/store.js'); const ui = await import('./js/ui.js');
    return (await store.entriesFor(ui.todayKey())).find((e) => e.name === 'Wrap');
  });
  assert.equal(wrap.meal, 'dinner');
  assert.equal(wrap.per100.sodium, 800);
  assert.equal(wrap.per100.protein, 35);
  // a typed amount is kept: the values are for 150 g, stored per 100 g
  await page.locator('#toast button').click();
  await settle();
  await page.locator('[data-meal="dinner"] [data-add]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('[data-quicklog]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('.ql-text').fill('greek yoghurt 150g 99kcal 15p 9c 0.45f');
  await topSheet().locator('.ql-total').waitFor({ timeout: 4000 });
  assert.match(await topSheet().locator('.ql-row').nth(0).textContent(), /150 g, your values/);
  await topSheet().locator('[data-log]').click();
  await settle();
  assert.equal(await eaten(), before + 99);
  const yog = await page.evaluate(async () => {
    const store = await import('./js/store.js'); const ui = await import('./js/ui.js');
    return (await store.entriesFor(ui.todayKey())).find((e) => e.name === 'Greek yoghurt');
  });
  assert.equal(yog.amount, 150);
  assert.equal(yog.unit, 'g');
  assert.equal(yog.servingLabel ?? null, null);
  assert.equal(yog.per100.kcal, 66);
  assert.equal(yog.per100.protein, 10);
  await page.locator('#toast button').click();
  await settle();
  assert.equal(await eaten(), before);
});

await step('water & supplements share a swipe card; supplements: add, tick off (counts towards nutrients), untick, edit', async () => {
  await page.goto(BASE + '#/nutrients');
  await page.locator('[data-m="day"]').click(); // a single day's total
  await page.waitForTimeout(1300); // let the numbers finish counting up
  const vitD = async () => Number((await page.locator('[data-k="vitD"] [data-v]').textContent()).replace(/,/g, ''));
  const before = await vitD();
  await page.goto(BASE + '#/today');
  await settle();
  const daily = page.locator('.daily');
  assert.equal(await daily.locator('.daily-page').count(), 3, 'one card, three pages: water, supplements, medications');
  // order on Today: meals, then water & supplements, then Apple Health
  const order = await page.evaluate(() => {
    const kids = [...document.querySelector('#view').children];
    const at = (sel) => kids.findIndex((k) => k.matches(sel) || k.querySelector(sel));
    return [at('[data-meal="breakfast"]'), at('.daily'), at('[aria-label="Apple Health"]')];
  });
  assert.ok(order[0] < order[1] && order[1] < order[2], `cards in order: ${order}`);
  assert.equal(await page.locator('.section-h span', { hasText: /^Supplements$/ }).count(), 0, 'no separate supplements section');
  // tap the Supplements tab to swipe across
  await daily.locator('[data-page="1"]').click();
  await page.waitForTimeout(600);
  assert.equal(await daily.locator('[data-page="1"]').getAttribute('aria-selected'), 'true');
  const card = page.locator('.supps');
  await card.locator('[data-add-supp]').click();
  await page.waitForTimeout(400);
  const s = topSheet();
  await s.locator('[data-name]').fill('Vitamin D3');
  await s.locator('[data-dose]').fill('1 capsule');
  await s.locator('[data-text]').fill('vitamin d 25µg, vitamin k 100mcg');
  assert.match(await s.locator('[data-parsed]').textContent(), /Vitamin D 25µg · Vitamin K 100µg/);
  await s.locator('[data-save]').click();
  await settle();
  const pill = card.locator('.supp-pill', { hasText: 'Vitamin D3' });
  assert.match(await pill.textContent(), /1 capsule/);
  assert.equal(await pill.getAttribute('aria-checked'), 'false');
  const kcal = await eaten();
  await pill.click();
  await settle();
  assert.equal(await pill.getAttribute('aria-checked'), 'true');
  assert.match(await card.locator('[data-count]').textContent(), /1 of 1 taken/);
  assert.equal(await daily.locator('[data-supp-badge]').textContent(), '1/1');
  assert.equal(await eaten(), kcal, 'no calories added');
  assert.equal(await page.locator('[data-meal] .item', { hasText: 'Vitamin D3' }).count(), 0, 'not shown in a meal');
  await page.goto(BASE + '#/nutrients');
  await page.waitForTimeout(1300);
  assert.ok(Math.abs(await vitD() - (before + 25)) < 0.11, 'counts towards vitamin D');
  await page.goto(BASE + '#/today');
  await settle();
  assert.equal(await daily.locator('[data-page="1"]').getAttribute('aria-selected'), 'true', 'remembers the page');
  await card.locator('.supp-pill', { hasText: 'Vitamin D3' }).click();
  await settle();
  assert.equal(await card.locator('.supp-pill', { hasText: 'Vitamin D3' }).getAttribute('aria-checked'), 'false', 'untick removes it');
  // edit mode: tapping opens the editor instead of ticking
  await card.locator('[data-supp-edit]').click();
  await card.locator('.supp-pill', { hasText: 'Vitamin D3' }).click();
  await page.waitForTimeout(400);
  await topSheet().locator('[data-dose]').fill('2 capsules');
  await topSheet().locator('[data-save]').click();
  await settle();
  assert.match(await card.locator('.supp-pill', { hasText: 'Vitamin D3' }).textContent(), /2 capsules/);
  await card.locator('[data-supp-edit]').click(); // Done
  // back to the water page for the next steps
  await daily.locator('[data-page="0"]').click();
  await page.waitForTimeout(600);
});

await step('water jar overflows once the goal is beaten', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  const glass = page.locator('.glass');
  const goal = Number(await page.locator('[data-wg]').textContent()) * 1000;
  let have = Number(await page.locator('[data-wv]').textContent()) * 1000;
  while (have <= goal) { await page.locator('[data-add="500"]').click(); await page.waitForTimeout(250); have += 500; }
  await settle();
  assert.match(await glass.getAttribute('class'), /\bover\b/);
  assert.match(await page.locator('[data-wleft]').textContent(), /Overflowing: .* ml past your goal/);
  assert.equal(await glass.locator('.spill').evaluate((g) => getComputedStyle(g).opacity), '1');
  assert.equal(await glass.locator('.bead').count(), 0, 'no droplets sitting on the jar');
  assert.equal(await glass.locator('.spill .stream').count(), 0, 'no dashed streams');
  // drops replay when you drink more, the pool just stays
  await page.locator('[data-add="250"]').click();
  await page.waitForTimeout(700);
  const moving = await glass.locator('.trickle').first().evaluate((g) => g.getCTM().f !== 0 || Number(getComputedStyle(g).opacity) > 0);
  assert.ok(moving, 'overflow drops running');
  await page.waitForTimeout(2800);
  assert.equal(await glass.locator('.puddle').evaluate((e) => getComputedStyle(e).transform), 'none', 'pool stays');
});

await step('central + button opens add food; one dark cinematic look on every screen, each with its own backdrop', async () => {
  await page.goto(BASE + '#/today');
  await page.waitForTimeout(400);
  await page.locator('[data-fab]').click();
  await page.waitForTimeout(450);
  assert.match(await topSheet().locator('h2').textContent(), /^Add to (Breakfast|Lunch|Dinner|Snacks)$/);
  await closeTop();
  // White text on a dark page, and the Appearance switch is gone
  const look = await page.evaluate(() => ({ text: getComputedStyle(document.body).color, bg: getComputedStyle(document.documentElement).backgroundColor, route: document.body.dataset.route }));
  assert.equal(look.text, 'rgb(246, 244, 236)');
  assert.equal(look.bg, 'rgb(18, 17, 14)');
  assert.equal(look.route, 'today');
  await page.goto(BASE + '#/settings');
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => document.body.dataset.route), 'settings', 'each screen picks its own backdrop');
  assert.ok(await page.locator('[data-theme="dark"]').isHidden(), 'no appearance switch');
});

await step('tracked nutrients: presets, toggles, per-group select/clear, targets with reset, hidden everywhere, history kept', async () => {
  const today = await page.evaluate(async () => (await import('./js/ui.js')).todayKey());
  const yesterday = await page.evaluate(async () => { const ui = await import('./js/ui.js'); return ui.addDays(ui.todayKey(), -1); });
  // Yesterday's food has vitamin E and folate; it was logged before vitamin E was tracked.
  await page.evaluate(async ([y]) => {
    const store = await import('./js/store.js'); const n = await import('./js/nutrients.js');
    await store.saveEntry({ id: 'e-trk1', date: y, meal: 'lunch', name: 'Almonds', unit: 'g', amount: 100, per100: n.normNutrients({ kcal: 600, protein: 20, carbs: 10, fat: 50, vitE: 25, folate: 50 }), ts: 1 });
  }, [yesterday]);
  const settings = () => page.evaluate(async () => { const store = await import('./js/store.js'); store.resetCache(); return store.getSettings(); });
  const counts = async () => {
    await page.waitForTimeout(1300);
    const n = async (sel) => Number(await page.locator(sel).textContent());
    return (await n('[data-low]')) + (await n('[data-mid]')) + (await n('[data-ok]'));
  };

  await page.goto(BASE + '#/tracked');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('[data-preset="core"]').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('.trk-row').count(), 32);
  assert.equal(await page.locator('.trk-row.on').count(), 17);
  assert.equal(await page.locator('[data-k="vitE"] [data-on]').isChecked(), false);
  assert.match(await page.locator('[data-k="vitA"] [data-ulnote]').textContent(), /Upper limit 3,000 µg[\s\S]*Applies to preformed vitamin A \(retinol\) only\. Beta-carotene from plants doesn't count\./);
  assert.match(await page.locator('[data-k="magnesium"] [data-ulnote]').textContent(), /Applies to supplements only\./);
  await page.goto(BASE + '#/nutrients');
  assert.equal(await page.locator('.bar-row').count(), 17);
  assert.equal(await page.locator('[data-k="vitE"]').count(), 0);
  assert.equal(await counts(), 17);

  // Extended preset: vitamin E, choline, B6, B1, B2, B3, phosphorus switched on from today
  await page.goto(BASE + '#/tracked');
  await page.waitForTimeout(400);
  await page.locator('[data-preset="extended"]').click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.trk-row.on').count(), 24);
  assert.equal(await page.locator('[data-preset="extended"]').getAttribute('aria-selected'), 'true');
  let s = await settings();
  assert.equal(s.trackedSince.vitE, today);
  assert.equal(s.trackedSince.vitC, undefined, 'Core nutrients keep their full history');
  // Edit a target, then reset it
  await page.locator('[data-k="vitE"] [data-target]').fill('20');
  await page.locator('[data-k="vitE"] [data-target]').dispatchEvent('change');
  await page.waitForTimeout(200);
  assert.ok(await page.locator('[data-k="vitE"] [data-reset]').isVisible());
  assert.match(await page.locator('[data-k="vitE"] [data-def]').textContent(), /Default: 15 mg, upper limit 1,000 mg/);
  assert.equal((await settings()).micros.vitE, 20);
  await page.locator('[data-k="vitE"] [data-reset]').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('[data-k="vitE"] [data-target]').inputValue(), '15');
  assert.ok(await page.locator('[data-k="vitE"] [data-reset]').isHidden());

  // Nutrients today shows the 24; yesterday keeps yesterday's 17 (vitamin E wasn't tracked then)
  await page.goto(BASE + '#/nutrients');
  await page.locator('[data-m="day"]').click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.bar-row').count(), 24);
  assert.equal(await counts(), 24);
  await page.locator('[data-prev]').click();
  await page.waitForTimeout(1300);
  assert.equal(await page.locator('[data-k="vitE"]').count(), 0, 'not tracked yesterday');
  assert.equal(await page.locator('.bar-row').count(), 17);
  assert.equal(await counts(), 17, 'past day: judged on what was tracked that day');
  // Back to today first: on a Monday, yesterday's week is last week (when vitamin E wasn't tracked at all)
  await page.locator('[data-next]').click();
  await page.waitForTimeout(400);
  assert.ok(await page.locator('[data-next]').isDisabled(), 'back on today');
  // This week's average leaves out days before vitamin E was switched on
  await page.locator('[data-m="week"]').click();
  await page.waitForTimeout(1300);
  assert.equal(await page.locator('[data-k="vitE"] [data-v]').textContent(), '0', "yesterday's 25 mg isn't averaged in");
  await page.locator('[data-m="day"]').click();
  await page.waitForTimeout(400);

  // Switching a nutrient off hides it everywhere; its data stays
  await page.goto(BASE + '#/tracked');
  await page.waitForTimeout(400);
  await page.locator('[data-k="folate"] .switch').click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-preset="extended"]').getAttribute('aria-selected'), 'false');
  assert.match(await page.locator('[data-preset-note]').textContent(), /Custom/);
  // Yesterday's meal keeps yesterday's tracked list (folate on, vitamin E not yet)
  await page.goto(BASE + `#/meal?m=lunch&d=${yesterday}`);
  await page.waitForTimeout(500);
  assert.match(await page.locator('[data-info]').textContent(), /Folate/);
  assert.doesNotMatch(await page.locator('[data-info]').textContent(), /Vitamin E/);
  // Today it's hidden everywhere
  await page.goto(BASE + `#/meal?m=lunch&d=${today}`);
  await page.waitForTimeout(500);
  assert.doesNotMatch(await page.locator('[data-info]').textContent(), /Folate/);
  assert.match(await page.locator('[data-info]').textContent(), /Vitamin E/);
  await page.goto(BASE + '#/nutrients');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('[data-k="folate"]').count(), 0);
  await page.goto(BASE + '#/tracked');
  await page.waitForTimeout(400);
  await page.locator('[data-k="folate"] .switch').click();
  await page.waitForTimeout(300);
  assert.equal((await settings()).trackedSince.folate, undefined);
  await page.goto(BASE + `#/meal?m=lunch&d=${yesterday}`);
  await page.waitForTimeout(500);
  assert.match(await page.locator('[data-info]').textContent(), /Folate \(B9\)\s*50 µg/);

  // Per-group Clear / Select all
  await page.goto(BASE + '#/tracked');
  await page.waitForTimeout(400);
  await page.locator('[data-none="minerals"]').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.trk-row.on').count(), 24 - 9);
  await page.locator('[data-all="minerals"]').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.trk-row.on').count(), 24 - 9 + 15);
  await page.locator('[data-preset="all"]').click();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('.trk-row.on').count(), 32);
  assert.match(await page.locator('[data-count]').textContent(), /32 of 32 tracked/);

  // Upper limits that only apply to part of the intake
  await page.evaluate(async ([t]) => {
    const store = await import('./js/store.js'); const n = await import('./js/nutrients.js');
    // Vitamin A from food without a retinol split: note only, never flagged
    await store.saveEntry({ id: 'e-trk2', date: t, meal: 'dinner', name: 'Liver', unit: 'g', amount: 100, per100: n.normNutrients({ kcal: 150, vitA: 5000, magnesium: 300 }), ts: 2 });
    // 500 mg magnesium from a supplement: over the 350 mg supplement limit
    await store.saveEntry({ id: 'e-trk3', date: t, meal: 'supplements', name: 'Magnesium', unit: 'g', amount: 100, per100: store.supplementNutrients({ magnesium: 500 }), ts: 3 });
  }, [today]);
  await page.goto(BASE + `#/meal?m=dinner&d=${today}`); // the meal pages above moved the shared date to yesterday
  await page.waitForTimeout(300);
  await page.goto(BASE + '#/nutrients');
  await page.waitForTimeout(1300);
  const vA = page.locator('[data-k="vitA"]');
  assert.notEqual(await vA.locator('[data-pill]').textContent(), 'Over upper limit');
  assert.match(await vA.locator('[data-ul]').textContent(), /Upper limit 3,000 µg\.\s*Applies to preformed vitamin A \(retinol\) only/);
  const mg = page.locator('[data-k="magnesium"]');
  assert.equal(await mg.locator('[data-pill]').textContent(), 'Over upper limit');
  assert.match(await mg.locator('[data-ul]').textContent(), /Above the upper limit of 350 mg from supplements\.\s*Applies to supplements only\./);
  // With retinol given separately, vitamin A is checked against the limit
  await page.evaluate(async ([t]) => {
    const store = await import('./js/store.js'); const n = await import('./js/nutrients.js');
    await store.saveEntry({ id: 'e-trk2', date: t, meal: 'dinner', name: 'Liver', unit: 'g', amount: 100, per100: n.normNutrients({ kcal: 150, vitA: 5000, retinol: 4800 }), ts: 2 });
    window.dispatchEvent(new CustomEvent('data-changed'));
  }, [today]);
  await page.waitForTimeout(1300);
  assert.equal(await vA.locator('[data-pill]').textContent(), 'Over upper limit');

  // Quick log takes any nutrient, value then name; anything missing counts as 0
  await page.goto(BASE + '#/today');
  await settle();
  await page.locator('[data-meal="snacks"] [data-add]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('[data-quicklog]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('.ql-text').fill('multivit 15MG Vitamin E 550mg choline 1.3mg vitamin b6');
  await topSheet().locator('.ql-total').waitFor({ timeout: 4000 });
  assert.match(await topSheet().locator('.ql-row').nth(0).textContent(), /Vitamin E 15mg[\s\S]*Choline 550mg[\s\S]*Vitamin B6 1.3mg/);
  await topSheet().locator('[data-log]').click();
  await settle();
  const mv = await page.evaluate(async () => {
    const store = await import('./js/store.js'); const ui = await import('./js/ui.js');
    return (await store.entriesFor(ui.todayKey())).find((e) => e.name === 'Multivit');
  });
  assert.equal(mv.per100.vitE, 15);
  assert.equal(mv.per100.choline, 550);
  assert.equal(mv.per100.vitB6, 1.3);
  assert.equal(mv.per100.iron, 0);
  assert.equal(mv.per100.kcal, 0);

  // Clean up: back to Core, remove the test entries
  await page.evaluate(async () => {
    const store = await import('./js/store.js'); const ui = await import('./js/ui.js'); const n = await import('./js/nutrients.js');
    for (const id of ['e-trk1', 'e-trk2', 'e-trk3']) await store.deleteEntry(id);
    const mvs = (await store.entriesFor(ui.todayKey())).filter((e) => e.name === 'Multivit');
    for (const e of mvs) await store.deleteEntry(e.id);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, tracked: [...n.CORE_MICROS] });
  });
});

await step('starring a logged one-off food saves it with its nutrition (and repairs ones saved empty)', async () => {
  // A one-off food logged without saving it (only the entry has its nutrition)
  await page.evaluate(async () => {
    const store = await import('./js/store.js'); const n = await import('./js/nutrients.js'); const ui = await import('./js/ui.js');
    await store.saveEntry({ id: 'e-maki', date: ui.todayKey(), meal: 'snacks', foodId: null, name: 'Maki box', brand: '', unit: 'g', amount: 100, per100: n.normNutrients({ kcal: 263, protein: 8, carbs: 50, fat: 3, sugars: 5, satfat: 0.5, vitA: 10 }), estimated: [], ts: Date.now() });
  });
  await page.goto(BASE + '#/meal?m=snacks');
  await page.waitForTimeout(500);
  await page.locator('.meal-item', { hasText: 'Maki box' }).click();
  await page.waitForTimeout(450);
  await topSheet().locator('[data-fav]').click();
  await page.waitForTimeout(400);
  assert.match(await topSheet().locator('[data-preview]').textContent(), /263/, 'still shows its values after starring');
  await closeTop();
  await page.goto(BASE + '#/foods');
  await page.waitForTimeout(600);
  await page.locator('.result', { hasText: 'Maki box' }).click();
  await page.waitForTimeout(450);
  assert.match(await topSheet().locator('[data-preview]').textContent(), /263[\s\S]*8[\s\S]*50[\s\S]*3/);
  await topSheet().locator('input.big-input').fill('200');
  await page.waitForTimeout(200);
  assert.match(await topSheet().locator('[data-preview]').textContent(), /526/);
  await closeTop();
  const linked = await page.evaluate(async () => (await (await import('./js/db.js')).get('entries', 'e-maki')).foodId);
  assert.ok(linked, 'entry linked to the saved food');

  // A food saved empty by the old bug is repaired from its entry on update
  const c = await browser.newContext({ ...iphone });
  const p = await c.newPage();
  await p.goto(BASE + '#/today');
  await p.waitForTimeout(1200);
  await p.evaluate(async () => {
    const db = await import('./js/db.js'); const n = await import('./js/nutrients.js'); const ui = await import('./js/ui.js');
    await db.put('foods', { id: 'f-broken', name: 'Sushi', brand: '', unit: 'g', servings: [], source: 'entry', favourite: true, createdAt: 1 });
    await db.put('entries', { id: 'e-sushi', date: ui.todayKey(), meal: 'lunch', foodId: null, name: 'Sushi', brand: '', unit: 'g', amount: 100, per100: n.normNutrients({ kcal: 150, protein: 6, carbs: 28, fat: 1 }), estimated: [], ts: 5 });
    await db.put('kv', 4, 'dataVersion');
  });
  await p.reload();
  await p.waitForTimeout(1500);
  const fixed = await p.evaluate(async () => (await (await import('./js/db.js')).get('foods', 'f-broken')));
  assert.equal(fixed.per100.kcal, 150);
  assert.equal(fixed.per100.carbs, 28);
  assert.equal(fixed.source, 'custom');
  await c.close();
  await page.evaluate(async () => { const store = await import('./js/store.js'); await store.deleteEntry('e-maki'); });
});

await step('trends: calories chart with ranges, trend, goal and scrubbing; changes, score, coverage; settings via the gear', async () => {
  const c = await browser.newContext({ ...iphone });
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '#/today');
  await p.waitForTimeout(1500);
  // Five logged days this week: 2000, 2100, 2200, 2300, 2400 kcal (today is the last); 2 days with nothing.
  await p.evaluate(async () => {
    const store = await import('./js/store.js'); const n = await import('./js/nutrients.js'); const ui = await import('./js/ui.js'); const db = await import('./js/db.js');
    for (const e of await db.getAll('entries')) await store.deleteEntry(e.id);
    const kcal = [2000, 2100, 2200, 2300, 2400];
    for (let i = 0; i < 5; i++) {
      await store.saveEntry({ id: 'tr' + i, date: ui.addDays(ui.todayKey(), -(4 - i)), meal: 'lunch', name: 'Food', unit: 'g', amount: 100, per100: n.normNutrients({ kcal: kcal[i], protein: 100 + i * 10, carbs: 200, fat: 70, vitD: 15, calcium: 300 }), estimated: [], ts: i });
    }
    // A day with only a supplement doesn't count as logged.
    await store.saveEntry({ id: 'tr-s', date: ui.addDays(ui.todayKey(), -5), meal: 'supplements', name: 'Vit D', unit: 'g', amount: 100, per100: store.supplementNutrients({ vitD: 25 }), ts: 9 });
  });
  // Gear on Today opens Settings; back returns
  await p.locator('[data-settings]').click();
  await p.waitForTimeout(500);
  assert.match(p.url(), /#\/settings$/);
  await p.locator('.meal-top [data-back]').click();
  await p.waitForTimeout(500);
  assert.match(p.url(), /#\/today$/);

  await p.locator('.tabbar [data-tab="trends"]').click();
  await p.waitForTimeout(400);
  await p.locator('[data-r="1W"]').click();
  await p.waitForTimeout(1200);
  assert.equal(await p.locator('[data-metric]').inputValue(), 'kcal');
  assert.equal(await p.locator('[data-avg]').textContent(), '2,200');
  assert.match(await p.locator('[data-span]').textContent(), /5 of 7 days logged/);
  assert.equal(await p.locator('.tr-svg rect.b').count(), 5);
  assert.equal(await p.locator('.tr-svg .tl').count(), 1, 'trend line drawn');
  assert.equal(await p.locator('.tr-svg .goal').count(), 1, 'goal line drawn');
  assert.equal(await p.locator('.tr-svg .xl').count(), 7, 'a label for every day of the week');
  // Press on the chart to read a day
  await p.locator('.tr-svg').scrollIntoViewIfNeeded();
  const box = await p.locator('.tr-svg').boundingBox();
  await p.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
  await p.mouse.down();
  await p.waitForTimeout(100);
  assert.notEqual(await p.locator('[data-l1]').textContent(), 'Average');
  assert.match(await p.locator('.tr-svg').getAttribute('class'), /scrub/);
  await p.mouse.up();
  await p.waitForTimeout(100);
  assert.equal(await p.locator('[data-l1]').textContent(), 'Average');
  // Changes: 3-day average (2200–2400 = 2300) vs the 3 days before (2000, 2100 = 2050)
  assert.equal(await p.locator('.tr-change').count(), 4);
  assert.match(await p.locator('.tr-change').nth(0).textContent(), /3-day[\s\S]*\+250 kcal[\s\S]*Increase/);
  // Score card
  assert.equal(await p.locator('[data-logged]').textContent(), '5/7');
  assert.equal(await p.locator('[data-streak]').textContent(), '5');
  assert.equal(await p.locator('.tr-bar').count(), 7);
  await p.locator('[data-sd="30"]').click();
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.tr-bar').count(), 30);
  // Coverage lists every tracked nutrient; vitamin D is 100%, tap to chart it
  assert.equal(await p.locator('.tr-cov').count(), 17);
  assert.match(await p.locator('.tr-cov[data-chart-key="vitD"]').textContent(), /Vitamin D[\s\S]*15 µg\/day[\s\S]*100%/);
  assert.match(await p.locator('[data-strong]').textContent(), /Vitamin D/);
  assert.match(await p.locator('[data-weak]').textContent(), /Fibre0%/);
  await p.locator('.tr-cov[data-chart-key="calcium"]').click();
  await p.waitForTimeout(1000);
  assert.equal(await p.locator('[data-metric]').inputValue(), 'calcium');
  assert.equal(await p.locator('[data-avg]').textContent(), '300');
  assert.match(await p.locator('[data-u]').textContent(), /mg/);
  // Metric picker: protein; long ranges switch to weekly averages
  await p.locator('[data-metric]').selectOption('protein');
  await p.waitForTimeout(1000);
  assert.equal(await p.locator('[data-avg]').textContent(), '120');
  await p.locator('[data-r="1Y"]').click();
  await p.waitForTimeout(600);
  assert.match(await p.locator('[data-legend]').textContent(), /Weekly average/);
  // Choices are remembered
  await p.reload();
  await p.waitForTimeout(1200);
  assert.equal(await p.locator('[data-metric]').inputValue(), 'protein');
  assert.equal(await p.locator('[data-r="1Y"]').getAttribute('aria-selected'), 'true');
  assert.deepEqual(errs, []);
  await c.close();
});

await step('tab order: Today, Nutrients, +, Trends, Foods', async () => {
  assert.deepEqual(await page.locator('.tabbar a').evaluateAll((as) => as.map((a) => a.dataset.tab)), ['today', 'nutrients', 'trends', 'foods']);
});

await step('Today can step into future days to log ahead; tapping the date returns to today; Nutrients tabs: Day then Weekly average', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  const bar = page.locator('[data-datebar]');
  assert.match(await bar.textContent(), /Today/);
  assert.ok(!(await bar.locator('[data-next]').isDisabled()), 'can go forward from today');
  await bar.locator('[data-next]').click();
  await page.waitForTimeout(500);
  assert.match(await bar.textContent(), /Tomorrow/);
  // Log water for tomorrow
  await page.locator('.water [data-add="250"]').click();
  await page.waitForTimeout(500);
  const tomorrow = await page.evaluate(async () => { const ui = await import('./js/ui.js'); const store = await import('./js/store.js'); const k = ui.addDays(ui.todayKey(), 1); return (await store.waterFor(k)).reduce((s, w) => s + w.ml, 0); });
  assert.equal(tomorrow, 250);
  await bar.locator('[data-next]').click();
  await page.waitForTimeout(400);
  assert.doesNotMatch(await bar.textContent(), /Today|Tomorrow/);
  // Tap the date: straight back to today
  await bar.locator('[data-label]').click();
  await page.waitForTimeout(500);
  assert.match(await bar.textContent(), /Today/);
  assert.equal(await bar.locator('input[type=date]').count(), 1, 'on today the date opens the picker');
  // Clean up tomorrow's water
  await page.evaluate(async () => { const ui = await import('./js/ui.js'); const store = await import('./js/store.js'); for (const w of await store.waterFor(ui.addDays(ui.todayKey(), 1))) await store.deleteWater(w.id); });
  await page.goto(BASE + '#/nutrients');
  await page.waitForTimeout(400);
  assert.deepEqual(await page.locator('.seg [data-m]').evaluateAll((b) => b.map((x) => x.textContent)), ['Day', 'Weekly average']);
});

await step('supplements with calories show as their own line so meals + supplements = eaten', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  assert.ok(await page.locator('.extra-line').isHidden(), 'no line while supplements add nothing');
  await page.evaluate(async () => {
    const store = await import('./js/store.js'); const ui = await import('./js/ui.js');
    await store.saveEntry({ id: 'e-fishoil', date: ui.todayKey(), meal: 'supplements', suppId: 's-x', name: 'Fish oil', unit: 'g', amount: 100, per100: store.supplementNutrients({ kcal: 14, protein: 0.8, fat: 1 }), ts: Date.now() });
    window.dispatchEvent(new CustomEvent('data-changed'));
  });
  await settle();
  const line = page.locator('.extra-line');
  assert.ok(await line.isVisible());
  assert.match(await line.textContent(), /Supplements[\s\S]*14 kcal[\s\S]*P 0\.8[\s\S]*F 1/);
  // meals + supplements = eaten
  const mealsKcal = await page.locator('[data-meal] .meal-sub b').evaluateAll((bs) => bs.reduce((s, b) => s + Number(b.textContent.replace(/[^\d.]/g, '')), 0));
  assert.ok(Math.abs(mealsKcal + 14 - (await eaten())) <= 2, `${mealsKcal} + 14 vs ${await eaten()}`);
  await page.evaluate(async () => { const store = await import('./js/store.js'); await store.deleteEntry('e-fishoil'); window.dispatchEvent(new CustomEvent('data-changed')); });
  await settle();
  assert.ok(await line.isHidden());
});

await step('goals are remembered per day: changing goals or tracked nutrients today leaves earlier days as they were', async () => {
  const c = await browser.newContext({ ...iphone });
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '#/today');
  await p.waitForTimeout(1500);
  // Yesterday: 2,000 kcal against the 2,200 goal (on target), with some vitamin C
  await p.evaluate(async () => {
    const store = await import('./js/store.js'); const n = await import('./js/nutrients.js'); const ui = await import('./js/ui.js');
    await store.saveEntry({ id: 'e-gy', date: ui.addDays(ui.todayKey(), -1), meal: 'lunch', name: 'Lunch', unit: 'g', amount: 100, per100: n.normNutrients({ kcal: 2000, protein: 150, carbs: 200, fat: 70, vitC: 60 }), ts: 1 });
  });
  // Today: lower the calorie goal to 1,800 and the protein goal to 120, and stop tracking vitamin C
  await p.goto(BASE + '#/settings');
  await p.waitForTimeout(600);
  await p.locator('[data-s="kcal"]').fill('1800');
  await p.locator('[data-s="kcal"]').dispatchEvent('change');
  await p.locator('[data-s="protein"]').fill('120');
  await p.locator('[data-s="protein"]').dispatchEvent('change');
  await p.waitForTimeout(300);
  await p.goto(BASE + '#/tracked');
  await p.waitForTimeout(500);
  await p.locator('[data-k="vitC"] .switch').click();
  await p.waitForTimeout(300);
  const num = async (sel) => Number((await p.locator(sel).textContent()).replace(/[^\d.-]/g, ''));
  await p.goto(BASE + '#/today');
  await p.waitForTimeout(1300);
  assert.equal(await num('[data-goal]'), 1800, 'today uses the new goal');
  assert.equal(await p.locator('[data-macro="protein"] [data-g]').textContent(), '120');
  await p.locator('[data-datebar] [data-prev]').click();
  await p.waitForTimeout(1300);
  assert.equal(await num('[data-goal]'), 2200, "yesterday keeps yesterday's goal");
  assert.equal(await p.locator('[data-remaining-label]').textContent(), 'Remaining', 'still on target, not over');
  assert.equal(await num('[data-remaining]'), 200);
  assert.equal(await p.locator('[data-macro="protein"] [data-g]').textContent(), '160');
  // Nutrients: yesterday still tracks vitamin C, today doesn't
  await p.goto(BASE + '#/nutrients'); // still on yesterday, as Today was
  await p.waitForTimeout(1300);
  assert.match(await p.locator('.topbar .datesw').textContent(), /Yesterday/);
  assert.equal(await p.locator('[data-k="vitC"]').count(), 1, 'tracked yesterday');
  await p.locator('.topbar [data-next]').click();
  await p.waitForTimeout(800);
  assert.equal(await p.locator('[data-k="vitC"]').count(), 0, 'not tracked today');
  // Trends: the goal line steps from 2,200 to 1,800
  await p.goto(BASE + '#/trends');
  await p.waitForTimeout(400);
  await p.locator('[data-r="1W"]').click();
  await p.waitForTimeout(800);
  const d = await p.locator('.tr-svg .goal').getAttribute('d');
  assert.equal(new Set([...d.matchAll(/L[\d.]+ ([\d.]+)/g)].map((m) => m[1])).size, 2, 'two goal levels');
  // Stored history: a baseline plus today's change
  const h = await p.evaluate(async () => (await import('./js/db.js')).get('kv', 'goalHistory'));
  assert.equal(h.length, 2);
  assert.equal(h[0].goals.kcal, 2200);
  assert.equal(h[1].goals.kcal, 1800);
  assert.deepEqual(errs, []);
  await c.close();
});

await step('meal times: now by default, editable, shown and ordered by time; quick log too', async () => {
  await page.goto(BASE + '#/today');
  await settle();
  const now = await page.evaluate(async () => (await import('./js/store.js')).nowTime());
  // Log a food: the time defaults to now; set it to 07:30
  await page.locator('[data-meal="breakfast"] [data-add]').click();
  await page.waitForTimeout(400);
  await toSearch(); await topSheet().locator('input[type=search]').fill('blueberries');
  await page.waitForTimeout(600);
  await topSheet().locator('.result', { hasText: 'Blueberries' }).first().locator('.item-main').click();
  await page.waitForTimeout(450);
  const t = topSheet().locator('[data-time]');
  assert.ok(Math.abs(toMin(await t.inputValue()) - toMin(now)) <= 1, 'defaults to the current time');
  await t.fill('07:30');
  await topSheet().locator('[data-save]').click();
  await page.waitForTimeout(500);
  while (await page.locator('.sheet.open').count()) { await closeTop(); await page.waitForTimeout(300); }
  await settle();
  const item = page.locator('[data-meal="breakfast"] .item', { hasText: 'Blueberries' }).filter({ hasText: '07:30' });
  assert.equal(await item.count(), 1);
  assert.match(await item.locator('.item-meta').textContent(), /^07:30 · /);
  // Edit the time on the logged entry
  await item.click();
  await page.waitForTimeout(450);
  assert.equal(await topSheet().locator('[data-time]').inputValue(), '07:30');
  await topSheet().locator('[data-time]').fill('06:15');
  await topSheet().locator('[data-save]').click();
  await settle();
  const metas = await page.locator('[data-meal="breakfast"] .item .item-meta').allTextContents();
  assert.match(metas[0], /^06:15 · /, 'earliest first within the meal');
  // Quick log carries a time too
  await page.locator('[data-meal="snacks"] [data-add]').click();
  await page.waitForTimeout(400);
  await topSheet().locator('[data-quicklog]').click();
  await page.waitForTimeout(400);
  assert.ok(Math.abs(toMin(await topSheet().locator('[data-time]').inputValue()) - toMin(now)) <= 1);
  await topSheet().locator('[data-time]').fill('15:45');
  await topSheet().locator('.ql-text').fill('apple 52kcal 0.3p 14c 0.2f');
  await topSheet().locator('.ql-total').waitFor({ timeout: 4000 });
  await topSheet().locator('[data-log]').click();
  await settle();
  const ql = await page.evaluate(async () => { const store = await import('./js/store.js'); const ui = await import('./js/ui.js'); return (await store.entriesFor(ui.todayKey())).find((e) => e.name === 'Apple'); });
  assert.equal(ql.time, '15:45');
  await page.evaluate(async () => {
    const store = await import('./js/store.js'); const ui = await import('./js/ui.js');
    for (const e of await store.entriesFor(ui.todayKey())) if (e.name === 'Apple' || e.time === '06:15') await store.deleteEntry(e.id);
    window.dispatchEvent(new CustomEvent('data-changed'));
  });
});

await step('database upgrade adds the gut store and keeps every existing entry', async () => {
  const c = await browser.newContext({ ...iphone });
  const p = await c.newPage();
  await p.goto(BASE + 'manifest.webmanifest');
  // An install from before the Gut log: database version 1 with a logged food
  await p.evaluate(async () => {
    const db = await new Promise((r) => {
      const q = indexedDB.open('macrotracker', 1);
      q.onupgradeneeded = () => {
        const d = q.result;
        d.createObjectStore('kv');
        d.createObjectStore('foods', { keyPath: 'id' });
        d.createObjectStore('recipes', { keyPath: 'id' });
        d.createObjectStore('entries', { keyPath: 'id' }).createIndex('date', 'date');
        d.createObjectStore('water', { keyPath: 'id' }).createIndex('date', 'date');
      };
      q.onsuccess = () => r(q.result);
    });
    const d = new Date(); const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await new Promise((r) => { const t = db.transaction('entries', 'readwrite'); t.objectStore('entries').put({ id: 'e-keep', date: key, meal: 'lunch', name: 'Kept lunch', unit: 'g', amount: 100, per100: { kcal: 640, protein: 30, carbs: 70, fat: 20 }, ts: 1 }); t.oncomplete = r; });
    db.close();
  });
  await p.goto(BASE + '#/today');
  await p.waitForTimeout(1800);
  assert.equal(Number((await p.locator('[data-eaten]').textContent()).replace(/,/g, '')), 640, 'old entry still counted');
  assert.match(await p.locator('[data-meal="lunch"]').textContent(), /Kept lunch/);
  const info = await p.evaluate(async () => { const db = await import('./js/db.js'); return { gut: (await db.getAll('gut')).length, entries: (await db.getAll('entries')).length }; });
  assert.deepEqual(info, { gut: 0, entries: 1 });
  await c.close();
});

await step('gut log: quick add from Today, weekly summary, foods before, triggers, blood banner, history filter, edit/delete, CSV, backup', async () => {
  const c = await browser.newContext({ ...iphone, acceptDownloads: true });
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(BASE + '#/today');
  await p.waitForTimeout(1500);
  const top = () => p.locator('.sheet.open').last();
  // Quick add from Today: tap a type, tap Save (time defaults to now)
  const card = p.locator('.gut-today');
  assert.match(await card.textContent(), /Nothing logged today/);
  await card.locator('[data-gut-add]').click();
  await p.waitForTimeout(450);
  assert.ok(await top().locator('[data-save]').isDisabled(), 'needs a type first');
  const now = await p.evaluate(async () => (await import('./js/store.js')).nowTime());
  assert.equal(await top().locator('[data-time]').inputValue(), now);
  assert.equal(await top().locator('[data-bristol]').count(), 7);
  assert.match(await top().locator('[data-bristol="4"]').textContent(), /Smooth snake/);
  await top().locator('[data-bristol="4"]').click();
  await top().locator('[data-save]').click();
  await p.waitForTimeout(600);
  assert.match(await card.textContent(), /1 today[\s\S]*type 4 \(normal\)/);

  // Seed history: foods with times, loose/hard/normal entries over the past days
  await p.evaluate(async () => {
    const store = await import('./js/store.js'); const n = await import('./js/nutrients.js'); const ui = await import('./js/ui.js');
    const d = (k) => ui.addDays(ui.todayKey(), -k);
    const food = (id, k, time, name) => store.saveEntry({ id, date: d(k), meal: 'dinner', name, unit: 'g', amount: 100, per100: n.normNutrients({ kcal: 300 }), time, ts: 1 });
    await food('f1', 3, '19:00', 'Chilli con carne'); await food('f2', 3, '19:00', 'Rice');
    await food('f3', 5, '19:00', 'Chilli con carne'); await food('f4', 5, '19:00', 'Rice');
    await food('f5', 7, '19:00', 'Rice'); await food('f6', 9, '19:00', 'Rice');
    const gut = (id, k, time, bristol, extra = {}) => store.saveGut({ id, date: d(k), time, bristol, urgency: 0, pain: 0, bloating: 0, tags: [], ...extra });
    await gut('g1', 2, '09:00', 7, { urgency: 3, pain: 7, bloating: 6 });
    await gut('g2', 4, '09:00', 6, { urgency: 2, pain: 5, bloating: 4 });
    await gut('g3', 6, '09:00', 4);
    await gut('g4', 8, '09:00', 4);
    await gut('g5', 40, '09:00', 1, { straining: true, notes: 'old one' });
  });
  await card.locator('.gut-link').click();
  await p.waitForTimeout(900);
  assert.match(p.url(), /#\/gut$/);
  // Weekly summary (last 7 days: today's type 4, g1, g2, g3)
  const w = p.locator('.gut-week');
  assert.match(await w.locator('[data-wspan]').textContent(), /4 entries/);
  assert.equal(await w.locator('[data-perday]').textContent(), '0.6');
  assert.equal(await w.locator('[data-urg]').textContent(), '2/7');
  assert.equal(await w.locator('[data-pain]').textContent(), '3');
  assert.match(await w.locator('[data-split]').textContent(), /0%\s*Hard[\s\S]*50%\s*Normal[\s\S]*50%\s*Loose/);
  // Possible triggers: chilli before both loose entries, never before normal ones
  const trig = p.locator('.gut-table');
  assert.match(await trig.locator('tbody tr').first().textContent(), /Chilli con carne\s*2\/2/);
  // History: 30 days by default (the 40-day-old entry hidden), foods 6–48 h before a loose entry
  assert.equal(await p.locator('.gut-row').count(), 5);
  const g1 = p.locator('[data-gut-id="g1"]');
  assert.match(await g1.locator('[data-foods]').textContent(), /Chilli con carne, Rice/);
  assert.equal(await p.locator('[data-gut-id="g3"] [data-foods]').count(), 0, 'normal entries show no food list');
  await p.locator('[data-range="all"]').evaluate((x) => x.click());
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.gut-row').count(), 6);
  await p.locator('[data-range="7"]').evaluate((x) => x.click());
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.gut-row').count(), 4);
  await p.locator('[data-range="custom"]').evaluate((x) => x.click());
  await p.waitForTimeout(200);
  const day = (k) => p.evaluate(async (k) => { const ui = await import('./js/ui.js'); return ui.addDays(ui.todayKey(), -k); }, k);
  await p.locator('[data-from]').fill(await day(5));
  await p.locator('[data-from]').dispatchEvent('change');
  await p.locator('[data-to]').fill(await day(3));
  await p.locator('[data-to]').dispatchEvent('change');
  await p.waitForTimeout(300);
  assert.deepEqual(await p.locator('.gut-row').evaluateAll((r) => r.map((x) => x.dataset.gutId)), ['g2']);
  // No blood yet: no banner. Log one with blood: the banner shows in the sheet and on the page
  assert.ok(await p.locator('[data-blood]').isHidden());
  await p.locator('.meal-top [data-gut-add]').click();
  await p.waitForTimeout(450);
  await top().locator('[data-bristol="6"]').click();
  await top().locator('[data-urgency="2"]').click();
  await top().locator('[data-yn="blood"]').click();
  assert.ok(await top().locator('[data-blood-banner]').isVisible());
  assert.equal((await top().locator('[data-blood-banner]').textContent()).trim(), 'Blood in stool: contact your GP.');
  await top().locator('[data-yn="mucus"]').click();
  await top().locator('[data-tag="stress"]').click();
  await top().locator('[data-pain]').fill('6');
  await top().locator('[data-bloat]').fill('3');
  await top().locator('[data-notes]').fill('after a takeaway');
  await top().locator('[data-save]').click();
  await p.waitForTimeout(700);
  assert.ok(await p.locator('[data-blood]').isVisible());
  assert.match(await p.locator('[data-blood]').textContent(), /Blood in stool: contact your GP\./);
  const saved = await p.evaluate(async () => (await (await import('./js/store.js')).getGut()).find((g) => g.blood));
  assert.equal(saved.bristol, 6);
  assert.equal(saved.urgency, 2);
  assert.equal(saved.mucus, true);
  assert.deepEqual(saved.tags, ['stress']);
  assert.equal(saved.pain, 6);
  assert.equal(saved.bloating, 3);
  assert.equal(saved.notes, 'after a takeaway');
  // Edit: change its type; then delete it (with Undo)
  await p.locator('[data-range="all"]').evaluate((x) => x.click());
  await p.waitForTimeout(300);
  await p.locator(`[data-gut-id="${saved.id}"]`).evaluate((x) => x.click());
  await p.waitForTimeout(450);
  assert.equal(await top().locator('[data-bristol="6"]').getAttribute('aria-checked'), 'true');
  await top().locator('[data-bristol="5"]').click();
  await top().locator('[data-save]').click();
  await p.waitForTimeout(600);
  assert.equal((await p.evaluate(async (id) => (await (await import('./js/db.js')).get('gut', id)), saved.id)).bristol, 5);
  // CSV export of every entry
  const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('[data-csv]').evaluate((x) => x.click())]);
  assert.match(dl.suggestedFilename(), /^pithos-gut-log-\d{4}-\d{2}-\d{2}\.csv$/);
  const path = join(await mkdtemp(join(tmpdir(), 'gut-')), dl.suggestedFilename());
  await dl.saveAs(path);
  const lines = (await readFile(path, 'utf8')).replace(/^﻿/, '').trim().split('\r\n');
  assert.match(lines[0], /^Date,Time,Bristol type,Category,/);
  assert.equal(lines.length, 1 + 7);
  assert.ok(lines.some((l) => /,5,normal,2,Strong,.*,Yes,Yes,Stress,after a takeaway$/.test(l)));
  // Backup includes the gut log
  const backup = await p.evaluate(async () => (await import('./js/db.js')).exportAll());
  assert.equal(backup.data.gut.length, 7);
  // Delete with swipe-less fallback: from the edit sheet
  await p.locator(`[data-gut-id="${saved.id}"]`).evaluate((x) => x.click());
  await p.waitForTimeout(450);
  await top().locator('[data-del]').click();
  await p.waitForTimeout(400);
  await top().locator('[data-yes]').click();
  await p.waitForTimeout(600);
  assert.equal(await p.locator(`[data-gut-id="${saved.id}"]`).count(), 0);
  assert.deepEqual(errs, []);
  await c.close();
});

await step('planner & pantry: pantry badges and +/-, recipes with tags and pantry links, week planner with totals, prep tomorrow on Today in the evening, log as eaten with pantry deduction, shopping list with restock and text export', async () => {
  const c = await browser.newContext({ ...iphone });
  // Pinned to the Wednesday of this week, so "tomorrow" is in the same planner week (on a Sunday it wouldn't be).
  const n = new Date();
  n.setDate(n.getDate() - ((n.getDay() + 6) % 7) + 2);
  const ymd = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`;
  await c.clock.setFixedTime(new Date(`${ymd}T19:00:00`)); // an evening
  const p = await c.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  const top = () => p.locator('.sheet.open').last();
  const tap = (loc) => loc.evaluate((x) => x.click());
  await p.goto(BASE + '#/today');
  await p.waitForTimeout(1500);
  const before = await p.evaluate(async () => { const db = await import('./js/db.js'); return { entries: (await db.getAll('entries')).length, recipes: (await db.getAll('recipes')).length }; });

  // Foods → Planner & Pantry → Pantry: add an item through the form (a supplement with a daily dose)
  await p.goto(BASE + '#/foods');
  await p.waitForTimeout(600);
  await p.locator('[data-plan-entry]').click();
  await p.waitForTimeout(700);
  assert.match(p.url(), /#\/plan$/);
  await p.locator('[data-ptab="pantry"]').click();
  await p.waitForTimeout(500);
  await p.locator('[data-new-pantry]').click();
  await p.waitForTimeout(450);
  await top().locator('[data-f="name"]').fill('Vitamin D3');
  await top().locator('[data-loc="supplements"]').click();
  assert.equal(await top().locator('[data-f="unit"]').inputValue(), 'capsules');
  await top().locator('[data-f="qty"]').fill('12');
  await top().locator('[data-f="low"]').fill('10');
  await top().locator('[data-f="dailyDose"]').fill('1');
  await top().locator('[data-save]').click();
  await p.waitForTimeout(600);
  // More items (fridge milk expiring soon, frozen chicken, cupboard oats)
  await p.evaluate(async (ymd) => {
    const store = await import('./js/store.js'); const ui = await import('./js/ui.js');
    const list = await store.getPantry();
    list.push(
      { id: 'pi-oats', name: 'Oats', brand: 'Jordans', location: 'cupboard', qty: 400, unit: 'g', packSize: 1000, low: 200 },
      { id: 'pi-milk', name: 'Milk', location: 'fridge', qty: 600, unit: 'ml', packSize: 2000, low: 500, expiry: ui.addDays(ymd, 2) },
      { id: 'pi-chicken', name: 'Chicken breast', location: 'freezer', qty: 2, unit: 'items', perItem: 150, low: 1 },
    );
    await store.savePantry(list);
    window.dispatchEvent(new CustomEvent('data-changed'));
  }, ymd);
  await p.waitForTimeout(700);
  const row = (name) => p.locator('.pantry-row', { hasText: name });
  assert.match(await row('Vitamin D3').textContent(), /12 capsules[\s\S]*12 days left[\s\S]*Reorder in 5 days/);
  assert.match(await row('Milk').textContent(), /600 ml[\s\S]*Expires in 2 days/);
  assert.doesNotMatch(await row('Oats').textContent(), /Low stock/);
  // −/+ buttons: capsules step by 1, grams by 10; at the low level the badge appears
  await tap(row('Vitamin D3').locator('[data-minus]'));
  await p.waitForTimeout(400);
  await tap(row('Vitamin D3').locator('[data-minus]'));
  await p.waitForTimeout(400);
  assert.match(await row('Vitamin D3').textContent(), /10 capsules[\s\S]*Low stock/);
  await tap(row('Oats').locator('[data-plus]'));
  await p.waitForTimeout(400);
  assert.match(await row('Oats').locator('[data-q]').textContent(), /410 g/);

  // Recipes: build one in the editor with a tag, a pantry-linked food and a prep note
  await p.locator('[data-ptab="recipes"]').click();
  await p.waitForTimeout(500);
  await p.locator('[data-new-recipe]').click();
  await p.waitForTimeout(450);
  await top().locator('[data-name]').fill('Overnight oats');
  await top().locator('[data-tag="breakfast"]').click();
  await top().locator('[data-add]').click();
  await p.waitForTimeout(450);
  await top().locator('input[type=search]').fill('oats');
  await p.waitForTimeout(700);
  await top().locator('.result').first().click();
  await p.waitForTimeout(500);
  const ed = top();
  await ed.locator('[data-pantry]').first().selectOption('pi-oats');
  await ed.locator('[data-amt]').first().fill('80');
  await ed.locator('[data-prep]').fill('Make overnight oats');
  await p.waitForTimeout(400);
  assert.match(await ed.locator('[data-total]').textContent(), /Kcal/);
  assert.ok(await ed.locator('[data-micros-box]').count());
  await ed.locator('[data-save]').click();
  await p.waitForTimeout(700);
  const oats = await p.evaluate(async () => (await (await import('./js/store.js')).getRecipes()).find((r) => r.name === 'Overnight oats'));
  assert.deepEqual(oats.tags, ['breakfast']);
  assert.equal(oats.prep, 'Make overnight oats');
  assert.equal(oats.items[0].pantryId, 'pi-oats');
  assert.equal(oats.items[0].amount, 80);
  assert.match(await p.locator('[data-recipe]', { hasText: 'Overnight oats' }).textContent(), /kcal[\s\S]*Breakfast[\s\S]*Prep: Make overnight oats/);
  // A second recipe with frozen chicken and milk; tag filter
  await p.evaluate(async () => {
    const store = await import('./js/store.js');
    await store.saveRecipe({ name: 'Chicken & rice', tags: ['dinner'], items: [
      { name: 'Chicken breast', unit: 'g', amount: 150, pantryId: 'pi-chicken', snapshot: { name: 'Chicken breast', unit: 'g', per100: { kcal: 106, protein: 24, carbs: 0, fat: 1 } } },
      { name: 'Rice', unit: 'g', amount: 75, snapshot: { name: 'Rice', unit: 'g', per100: { kcal: 350, protein: 7, carbs: 78, fat: 1 } } },
      { name: 'Milk', unit: 'ml', amount: 400, pantryId: 'pi-milk', snapshot: { name: 'Milk', unit: 'ml', per100: { kcal: 46, protein: 3.5, carbs: 4.8, fat: 1.7 } } },
    ] });
    window.dispatchEvent(new CustomEvent('data-changed'));
  });
  await p.waitForTimeout(700);
  await p.locator('[data-rtag="dinner"]').click();
  await p.waitForTimeout(500);
  assert.equal(await p.locator('[data-recipe]').count(), 1);
  assert.match(await p.locator('[data-recipe]').textContent(), /Chicken & rice[\s\S]*606 kcal/);

  // Planner: pick into slots; totals against goals; Move to…
  await p.locator('[data-ptab="planner"]').click();
  await p.waitForTimeout(800);
  const tomorrow = await p.evaluate(async (ymd) => (await import('./js/ui.js')).addDays(ymd, 1), ymd);
  const thisWeek = await p.evaluate(async () => { const pl = await import('./js/planner.js'); const ui = await import('./js/ui.js'); return pl.weekDates(pl.mondayOf(ui.todayKey())); });
  if (!thisWeek.includes(tomorrow)) { await p.locator('[data-wnext]').click(); await p.waitForTimeout(700); }
  await tap(p.locator(`[data-slot="${tomorrow}|breakfast"]`));
  await p.waitForTimeout(500);
  assert.match(await top().locator('[data-pick]').first().textContent(), /Overnight oats/, 'breakfast-tagged recipes first');
  await top().locator('[data-pick]', { hasText: 'Overnight oats' }).click();
  await p.waitForTimeout(700);
  await tap(p.locator(`[data-slot="${tomorrow}|lunch"]`));
  await p.waitForTimeout(500);
  await top().locator('[data-pick]', { hasText: 'Chicken & rice' }).click();
  await p.waitForTimeout(700);
  // Move tomorrow's chicken from lunch to dinner
  await tap(p.locator(`[data-slot="${tomorrow}|lunch"]`));
  await p.waitForTimeout(500);
  await top().locator('[data-move]').click();
  await top().locator(`[data-to="${tomorrow}|dinner"]`).click();
  await p.waitForTimeout(700);
  let plan = await p.evaluate(async () => (await import('./js/store.js')).getPlan());
  assert.ok(plan[tomorrow].dinner?.recipeId && !plan[tomorrow].lunch, 'moved to dinner');
  assert.match(await p.locator(`[data-slot="${tomorrow}|dinner"]`).textContent(), /Chicken & rice/);
  const day = p.locator('.plan-day', { has: p.locator(`[data-slot="${tomorrow}|dinner"]`) });
  assert.match(await day.locator('[data-tot]').textContent(), /\/2,200 kcal[\s\S]*P[\s\S]*\/160g/);
  // Prep tonight for tomorrow: the recipe note and the frozen chicken
  const prepCard = p.locator('.prep-card');
  assert.match(await prepCard.textContent(), /Make overnight oats[\s\S]*Defrost Chicken breast/);
  // Plan chicken for today's dinner too
  await p.evaluate(async (ymd) => {
    const store = await import('./js/store.js');
    const plan = await store.getPlan();
    const r = (await store.getRecipes()).find((x) => x.name === 'Chicken & rice');
    plan[ymd] = { ...(plan[ymd] || {}), dinner: { recipeId: r.id, servings: 1 } };
    await store.savePlan(plan);
  }, ymd);

  // Today (19:00): today's plan with Log as eaten, and tomorrow's prep
  await p.goto(BASE + '#/today');
  await p.waitForTimeout(1500);
  const card = p.locator('.plan-today');
  assert.ok(await card.isVisible());
  assert.match(await card.textContent(), /Today's plan[\s\S]*Dinner[\s\S]*Chicken & rice[\s\S]*Prep tonight for tomorrow[\s\S]*Make overnight oats[\s\S]*Defrost Chicken breast/);
  // Log as eaten: food log entry added, then asked before deducting from the pantry
  await tap(card.locator('[data-eat="dinner"]'));
  await p.waitForTimeout(800);
  assert.match(await top().textContent(), /Take these out of the pantry\?[\s\S]*Chicken breast: 1 item[\s\S]*Milk: 400 ml/);
  await top().locator('[data-yes]').click();
  await p.waitForTimeout(700);
  const after = await p.evaluate(async (ymd) => {
    const store = await import('./js/store.js'); const db = await import('./js/db.js');
    const pantry = await store.getPantry();
    return { chicken: pantry.find((x) => x.id === 'pi-chicken').qty, milk: pantry.find((x) => x.id === 'pi-milk').qty, dinner: (await store.entriesFor(ymd)).filter((e) => e.meal === 'dinner').map((e) => e.name), eaten: (await store.getPlan())[ymd].dinner.eaten, entries: (await db.getAll('entries')).length };
  }, ymd);
  assert.equal(after.chicken, 1);
  assert.equal(after.milk, 200);
  assert.deepEqual(after.dinner.sort(), ['Chicken breast', 'Milk', 'Rice']);
  assert.equal(after.eaten, true);
  assert.equal(after.entries, before.entries + 3, 'only the logged recipe was added to the food log');
  assert.match(await card.textContent(), /Eaten/);
  // Before 5pm the prep list isn't shown on Today
  await c.clock.setFixedTime(new Date(`${ymd}T16:00:00`));
  await p.reload();
  await p.waitForTimeout(1500);
  assert.doesNotMatch(await p.locator('.plan-today').textContent(), /Prep tonight/);

  // Shopping list: plan needs minus stock, low stock, manual items; tick, restock, export
  await p.goto(BASE + '#/plan');
  await p.waitForTimeout(600);
  await p.locator('[data-ptab="shopping"]').click();
  await p.waitForTimeout(900);
  const line = (key) => p.locator(`[data-line="${key}"]`);
  // Vitamin D at its low level; milk short for tomorrow's chicken (needs 400, have 200); chicken needed (1 left, 1 needed, low 1)
  assert.match(await line('p:pi-milk').textContent(), /Milk: 1 pack \(2 L\)[\s\S]*need/);
  assert.match(await line('p:pi-chicken').textContent(), /Chicken breast/);
  assert.ok(await line(`p:${(await p.evaluate(async () => (await (await import('./js/store.js')).getPantry()).find((x) => x.name === 'Vitamin D3').id))}`).count());
  assert.ok(await line('n:rice|g').count(), 'ingredients not in the pantry are listed too');
  await p.locator('[data-mname]').fill('Whiteboard');
  await p.locator('.shop-add button').click();
  await p.waitForTimeout(600);
  assert.equal(await p.locator('.shop-line', { hasText: 'Whiteboard' }).count(), 1);
  await tap(line('p:pi-milk').locator('input'));
  await p.waitForTimeout(300);
  await tap(p.locator('.shop-line', { hasText: 'Whiteboard' }).locator('input'));
  await p.waitForTimeout(300);
  assert.match(await p.locator('[data-bought]').textContent(), /Add 2 bought items to pantry/);
  // Export as plain text (ticked lines left out)
  await tap(p.locator('[data-text]'));
  await p.waitForTimeout(500);
  const text = await top().locator('[data-text]').inputValue();
  assert.match(text, /^Shopping list \(/);
  assert.match(text, /FREEZER\n- Chicken breast/);
  assert.match(text, /SUPPLEMENTS\n- Vitamin D3/);
  assert.doesNotMatch(text, /Whiteboard|Milk:/);
  await p.keyboard.press('Escape');
  await p.locator('.sheet.open [data-close]').last().click().catch(() => {});
  await p.waitForTimeout(400);
  await tap(p.locator('[data-bought]'));
  await p.waitForTimeout(800);
  const restocked = await p.evaluate(async () => { const store = await import('./js/store.js'); return { milk: (await store.getPantry()).find((x) => x.id === 'pi-milk').qty, manual: (await store.getShopping()).manual.length }; });
  assert.equal(restocked.milk, 2200, '200 ml + one 2 L pack');
  assert.equal(restocked.manual, 0, 'bought manual items are cleared, not added to the pantry');
  // Nothing else touched: recipes are the old ones plus the two new ones
  assert.equal(await p.evaluate(async () => (await (await import('./js/db.js')).getAll('recipes')).length), before.recipes + 2);
  assert.deepEqual(errs, []);
  await c.close();
});

await step('add-food sheet: Quick log is first and opens by default; then it opens on the tab used last (not Scan)', async () => {
  const c = await browser.newContext({ ...iphone });
  const p = await c.newPage();
  await p.goto(BASE + '#/today');
  await p.waitForTimeout(1500);
  const top = () => p.locator('.sheet.open').last();
  const open = async () => { await p.locator('[data-meal="lunch"] [data-add]').click(); await p.waitForTimeout(500); };
  const close = async () => { await top().locator('[data-close]').click(); await p.waitForTimeout(450); };
  const selected = () => top().locator('[data-tab][aria-selected="true"]').getAttribute('data-tab');
  await open();
  assert.deepEqual(await top().locator('[data-tab]').evaluateAll((b) => b.map((x) => x.textContent.trim())), ['Quick log', 'Search', 'My foods', 'Meals', 'Scan']);
  assert.equal(await selected(), 'type', 'Quick log the first time');
  assert.ok(await top().locator('.ql-text').isVisible(), 'the typing box is right there, no tap needed');
  assert.ok(await top().locator('input[type=search]').isHidden());
  await top().locator('[data-tab="search"]').click();
  await p.waitForTimeout(300);
  await close();
  await open();
  assert.equal(await selected(), 'search', 'remembers Search');
  await top().locator('[data-tab="mine"]').click();
  await p.waitForTimeout(300);
  await close();
  await open();
  assert.equal(await selected(), 'mine', 'remembers My foods');
  await top().locator('[data-tab="scan"]').click();
  await p.waitForTimeout(300);
  await close();
  await open();
  assert.equal(await selected(), 'mine', 'Scan is not remembered, so the camera never starts on its own');
  await top().locator('[data-tab="type"]').click();
  await p.waitForTimeout(300);
  await close();
  await open();
  assert.equal(await selected(), 'type');
  await c.close();
});

await step('Today: calorie ring first, then macros, then meals; ring and numbers match what was eaten; no score; no sideways scrolling', async () => {
  const c = await browser.newContext({ ...iphone });
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE);
  await p.waitForSelector('.hero .cal-card');
  await p.waitForTimeout(1100);
  assert.equal(await p.locator('[data-score], .status-card, .nchip').count(), 0, 'no day score or nutrient status on Today');
  // Order: calorie ring, macro cards, meals
  const order = await p.evaluate(() => [...document.querySelectorAll('#view > *')].map((e) => (e.matches('.hero') ? 'ring' : e.matches('.macro-grid') ? 'macros' : e.querySelector('[data-meal]') ? 'meals' : null)).filter(Boolean));
  assert.deepEqual(order.slice(0, 3), ['ring', 'macros', 'meals']);
  // Empty day: nothing drawn, full goal remaining
  assert.equal(await p.locator('[data-remaining-label]').textContent(), 'Remaining');
  assert.equal(await p.locator('.cal-ring .arc-bar').evaluate((x) => getComputedStyle(x).opacity), '0');
  await p.evaluate(async () => {
    const store = await import('./js/store.js');
    const db = await import('./js/db.js');
    const { todayKey } = await import('./js/ui.js');
    const foods = await db.getAll('foods');
    await store.logFood(foods[0], { date: todayKey(), meal: 'breakfast', amount: 250 });
  });
  await p.reload();
  await p.waitForSelector('.hero .cal-card');
  await p.waitForTimeout(1600);
  const n = async (sel) => Number((await p.locator(sel).first().textContent()).replace(/[^\d.-]/g, ''));
  const eaten = await n('[data-eaten]'), goal = await n('[data-goal]'), left = await n('[data-remaining]');
  assert.ok(eaten > 0);
  assert.ok(Math.abs(left - (goal - eaten)) <= 1, `remaining ${left} = goal - eaten (each rounded)`);
  assert.ok(Math.abs((await n('[data-pct]')) - (eaten / goal) * 100) <= 1, '% of goal');
  const off = Number(await p.locator('.cal-ring .arc-bar').evaluate((x) => x.style.strokeDashoffset));
  assert.ok(Math.abs(off - 100 * (1 - eaten / goal)) < 0.5, 'ring filled to eaten / goal');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await c.close();
});

await step('medications: own tab on Today; add with times, weekly days and a course length; tick doses; edit; delete with undo; upgrade adds doxycycline', async () => {
  const c = await browser.newContext({ ...iphone });
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  const top = () => p.locator('.sheet.open').last();
  await p.goto(BASE);
  await p.waitForSelector('.hero');
  await p.waitForTimeout(800);
  const daily = p.locator('.daily');
  assert.deepEqual(await daily.locator('[data-page]').evaluateAll((b) => b.map((x) => x.textContent.trim().split(' ')[0])), ['Water', 'Supplements', 'Medications']);
  // A new install starts with no medications
  assert.deepEqual(await p.evaluate(async () => (await import('./js/store.js')).getMedications()), []);
  await daily.locator('[data-page="2"]').click();
  await p.waitForTimeout(500);
  assert.match(await daily.locator('.meds [data-count]').textContent(), /Add your medications/);
  // Add: 2 capsules, morning and night, weekly on today's weekday, for 2 weeks
  await daily.locator('[data-add-med]').evaluate((x) => x.click());
  await p.waitForTimeout(450);
  await top().locator('[data-name]').fill('Test med');
  await top().locator('[data-dose]').fill('2 capsules');
  await top().locator('[data-time="night"]').click();
  await top().locator('[data-f="weekly"]').click();
  const dow = await p.evaluate(() => new Date().getDay());
  await top().locator(`[data-day="${dow}"]`).click();
  await top().locator('[data-l="course"]').click();
  await top().locator('[data-len-n]').fill('2');
  await top().locator('[data-len-unit]').selectOption('weeks');
  assert.match(await top().locator('[data-len-note]').textContent(), /^Last dose /);
  await top().locator('[data-save]').click();
  await p.waitForTimeout(700);
  const saved = (await p.evaluate(async () => (await import('./js/store.js')).getMedications()))[0];
  const today = await p.evaluate(async () => (await import('./js/ui.js')).todayKey());
  assert.equal(saved.name, 'Test med');
  assert.deepEqual(saved.times, ['morning', 'night']);
  assert.deepEqual(saved.freq, { type: 'weekly', days: [dow] });
  assert.equal(saved.start, today);
  assert.equal(saved.end, await p.evaluate(async (t) => (await import('./js/medications.js')).addDays(t, 13), today));
  // Two doses due today, ticked off one at a time
  const doses = daily.locator('.meds [data-dose]');
  assert.equal(await doses.count(), 2);
  assert.match(await doses.first().textContent(), /Test med[\s\S]*2 capsules · Morning/);
  await doses.first().evaluate((x) => x.click());
  await p.waitForTimeout(600);
  assert.equal(await daily.locator('[data-med-badge]').textContent(), '1/2');
  assert.equal(await daily.locator('.meds [data-dose]').first().getAttribute('aria-checked'), 'true');
  assert.match(await daily.locator('.meds [data-notes]').textContent(), /Test med: 14 days left/);
  const log = await p.evaluate(async () => (await import('./js/store.js')).getMedLog());
  assert.deepEqual(log[today], { [saved.id]: ['morning'] });
  // Not due tomorrow (weekly)
  assert.equal(await p.evaluate(async ([m, t]) => { const x = await import('./js/medications.js'); return x.isDueOn(m, x.addDays(t, 1)); }, [saved, today]), false);
  // Edit: every day, ongoing
  await daily.locator('[data-med-edit]').evaluate((x) => x.click());
  await p.waitForTimeout(300);
  await daily.locator('.meds [data-med]').first().evaluate((x) => x.click());
  await p.waitForTimeout(450);
  await top().locator('[data-f="daily"]').click();
  await top().locator('[data-l="ongoing"]').click();
  await top().locator('[data-save]').click();
  await p.waitForTimeout(600);
  const edited = (await p.evaluate(async () => (await import('./js/store.js')).getMedications()))[0];
  assert.deepEqual(edited.freq, { type: 'daily' });
  assert.equal(edited.end, null);
  // Delete, then undo
  await daily.locator('.meds [data-med]').first().evaluate((x) => x.click());
  await p.waitForTimeout(450);
  await top().locator('[data-del]').click();
  await p.waitForTimeout(500);
  assert.equal((await p.evaluate(async () => (await import('./js/store.js')).getMedications())).length, 0);
  await p.locator('#toast button').click();
  await p.waitForTimeout(500);
  assert.equal((await p.evaluate(async () => (await import('./js/store.js')).getMedications())).length, 1, 'undo puts it back');
  // Medications are in the backup
  const backup = await p.evaluate(async () => (await import('./js/db.js')).exportAll());
  assert.ok(backup.data.kv.some(([k]) => k === 'medications') && backup.data.kv.some(([k]) => k === 'medLog'));
  // An install from before medications existed gets doxycycline, 1 tablet every morning, ongoing
  await p.evaluate(async () => { const db = await import('./js/db.js'); await db.put('kv', 5, 'dataVersion'); await db.del('kv', 'medications'); });
  await p.reload();
  await p.waitForSelector('.hero');
  await p.waitForTimeout(2500);
  const up = await p.evaluate(async () => (await import('./js/store.js')).getMedications());
  assert.equal(up.length, 1);
  assert.equal(up[0].name, 'Doxycycline');
  assert.equal(up[0].dose, '1 tablet');
  assert.deepEqual(up[0].times, ['morning']);
  assert.deepEqual(up[0].freq, { type: 'daily' });
  assert.equal(up[0].end, null);
  await c.close();
});

await step('Samsung Health: card only in the Android app; sends each meal and water to Health Connect; shows up to date, then changed', async () => {
  // On the web there's no card
  assert.equal(await page.locator('[data-samsung]').isHidden(), true, 'hidden outside the Android app');
  const c = await browser.newContext({ ...iphone });
  // Pretend to be the Android app: a bridge that records what it's sent and answers OK
  await c.addInitScript(() => {
    // What was sent is kept across reloads, like Health Connect would
    window.__sent = JSON.parse(sessionStorage.getItem('sent') || '[]');
    const push = window.__sent.push.bind(window.__sent);
    window.__sent.push = (x) => { const n = push(x); sessionStorage.setItem('sent', JSON.stringify(window.__sent)); return n; };
    window.__opened = 0;
    window.PithosAndroid = { status: () => 'available', version: () => '1.0.7', openSettings: () => { window.__opened++; },
      send: (j) => { window.__sent.push(JSON.parse(j)); setTimeout(() => window.__pithosHealthDone({ ok: true, message: '' }), 60); },
      // Health Connect holds what was sent last, except the water (as if that write never arrived)
      check: () => { const d = window.__sent.at(-1); setTimeout(() => window.__pithosHealthCheck({ ok: true, message: '', meals: (d?.meals || []).filter((m) => m.has).map((m) => ({ name: m.label, time: m.start, kcal: m.n.kcal || 0, protein: m.n.protein || 0 })), waterMl: 0 }), 60); } };
  });
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(BASE);
  await p.waitForSelector('.hero');
  await p.waitForTimeout(800);
  const card = p.locator('[data-samsung]');
  assert.equal(await card.isVisible(), true);
  assert.equal(await card.locator('[data-sstatus]').textContent(), 'Nothing logged to send yet');
  assert.equal(await card.locator('[data-ssend]').isDisabled(), true);
  assert.equal(await card.locator('[data-shelp]').isVisible(), true, 'set-up help until the first send');
  await p.evaluate(async () => {
    const store = await import('./js/store.js');
    const db = await import('./js/db.js');
    const { todayKey } = await import('./js/ui.js');
    const foods = await db.getAll('foods');
    await store.logFood(foods[0], { date: todayKey(), meal: 'breakfast', amount: 200, time: '08:15' });
    await store.addWater(todayKey(), 500);
  });
  await p.reload();
  await p.waitForSelector('.hero');
  await p.waitForTimeout(900);
  assert.equal(await card.locator('[data-sstatus]').textContent(), 'Not sent yet');
  await card.locator('[data-ssend]').evaluate((x) => x.click());
  await p.waitForTimeout(700);
  const sent = await p.evaluate(() => window.__sent);
  const today = await p.evaluate(async () => (await import('./js/ui.js')).todayKey());
  assert.equal(sent.length, 1);
  assert.equal(sent[0].date, today);
  assert.equal(sent[0].waterMl, 500);
  const breakfast = sent[0].meals.find((m) => m.key === 'breakfast');
  assert.equal(breakfast.has, true);
  assert.equal(breakfast.start, '08:15');
  assert.ok(breakfast.n.kcal > 0 && breakfast.n.protein > 0);
  assert.equal(sent[0].meals.find((m) => m.key === 'lunch').has, false, 'empty meals are sent as empty, so old records get removed');
  assert.match(await card.locator('[data-sstatus]').textContent(), /^Up to date · sent at \d\d:\d\d$/);
  assert.equal(await card.locator('[data-shelp]').isHidden(), true);
  // Logging more shows it has changed since
  await p.evaluate(async () => { const store = await import('./js/store.js'); const { todayKey } = await import('./js/ui.js'); await store.addWater(todayKey(), 250); });
  await p.reload();
  await p.waitForSelector('.hero');
  await p.waitForTimeout(900);
  assert.match(await card.locator('[data-sstatus]').textContent(), /^Changed since you sent it at /);
  // Check Health Connect: breakfast is there with the same calories; the water isn't
  await card.locator('[data-sopen]').evaluate((x) => x.click());
  assert.equal(await p.evaluate(() => window.__opened), 1, 'opens Health Connect');
  await card.locator('[data-scheck]').evaluate((x) => x.click());
  await p.waitForTimeout(700);
  const sheet = p.locator('.sheet.open').last();
  assert.match(await sheet.locator('h2').textContent(), /Health Connect/);
  const txt = await sheet.textContent();
  assert.match(txt, /Breakfast\s*[\d,]+ kcal/);
  assert.doesNotMatch(txt, /Breakfast[^W]*Pithos has/, 'breakfast matches');
  assert.match(txt, /Water\s*0 ml \(Pithos has 750 ml\)/);
  assert.match(txt, /isn't in Health Connect yet/);
  assert.match(txt, /Pithos for Android 1\.0\.7/);
  await sheet.locator('[data-done]').click();
  await p.waitForTimeout(400);
  assert.equal(await p.locator('.sheet.open').count(), 0);
  await c.close();
});

await step('body: log weight and body fat from Today, BMI, chart with trend, goal and prediction, plan suggests targets and applies them, stone and pounds', async () => {
  const c = await browser.newContext({ ...iphone });
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  const top = () => p.locator('.sheet.open').last();
  await p.goto(BASE);
  await p.waitForSelector('.hero');
  await p.waitForTimeout(800);
  // Empty chart: the message has its own space and doesn't overlap the range buttons
  await p.goto(BASE + '#/body');
  await p.waitForTimeout(900);
  const gap = await p.evaluate(() => document.querySelector('[data-range]').getBoundingClientRect().top - document.querySelector('.body-empty').getBoundingClientRect().bottom);
  assert.ok(gap >= 0, 'empty message clear of the range buttons');
  await p.goto(BASE + '#/today');
  await p.waitForSelector('.hero');
  await p.waitForTimeout(600);
  const row = p.locator('.body-today');
  assert.match(await row.textContent(), /Track weight, BMI and body fat/);
  // Log from Today
  await row.locator('[data-b-add]').evaluate((x) => x.click());
  await p.waitForTimeout(450);
  assert.equal(await top().locator('h2').textContent(), 'Log weight');
  await top().locator('[data-kg]').fill('80.4');
  await top().locator('[data-fat]').fill('24.5');
  assert.match(await top().locator('[data-bmi]').textContent(), /Add your height/);
  await top().locator('[data-save]').click();
  await p.waitForTimeout(600);
  const today = await p.evaluate(async () => (await import('./js/ui.js')).todayKey());
  assert.deepEqual((await p.evaluate(async () => (await import('./js/store.js')).getBody())).map((e) => [e.date, e.weight, e.fat]), [[today, 80.4, 24.5]]);
  assert.match(await row.textContent(), /80\.4 kg · weighed today/);
  // Earlier weigh-ins: 0.1 kg a day down over four weeks
  await p.evaluate(async () => {
    const store = await import('./js/store.js');
    const { todayKey, addDays } = await import('./js/ui.js');
    for (let i = 28; i >= 1; i -= 2) await store.saveWeighIn({ date: addDays(todayKey(), -i), weight: Math.round((80.4 + i * 0.1) * 10) / 10, fat: null });
  });
  await p.goto(BASE + '#/body');
  await p.waitForTimeout(1200);
  assert.match(await p.locator('.body-stats').textContent(), /BMI—add your height/);
  assert.match(await p.locator('[data-pred]').textContent(), /Your trend: −0\.[67] kg a week/);
  assert.match(await p.locator('[data-pred]').textContent(), /Set a goal weight/);
  // The plan: male, 40, 180 cm, active, goal 75 kg, lose 0.5 kg a week
  const plan = p.locator('.body-plan');
  await plan.locator('[data-sx="male"]').click();
  await p.waitForTimeout(300);
  await plan.locator('[data-age]').fill('40'); await plan.locator('[data-age]').dispatchEvent('change');
  await p.waitForTimeout(300);
  await plan.locator('[data-cm]').fill('180'); await plan.locator('[data-cm]').dispatchEvent('change');
  await p.waitForTimeout(300);
  await plan.locator('[data-act]').selectOption('moderate');
  await p.waitForTimeout(300);
  await plan.locator('[data-gkg]').fill('75'); await plan.locator('[data-gkg]').dispatchEvent('change');
  await p.waitForTimeout(300);
  await plan.locator('[data-pace]').selectOption('-0.5');
  await p.waitForTimeout(600);
  const prof = await p.evaluate(async () => (await import('./js/store.js')).getProfile());
  assert.equal(prof.sex, 'male');
  assert.equal(prof.heightCm, 180);
  assert.equal(new Date().getFullYear() - prof.birthYear, 40);
  assert.equal(prof.goalWeight, 75);
  assert.equal(prof.pace, -0.5);
  // BMI from the trend weight and height; healthy-range note; predictions with dates
  const trendKg = await p.evaluate(async () => { const b = await import('./js/body.js'); const s = await import('./js/store.js'); return b.weightTrend(await s.getBody()).at(-1).trend; });
  assert.equal(await p.locator('[data-s-bmi]').textContent(), String(Math.round((trendKg / 1.8 ** 2) * 10) / 10));
  const pred = await p.locator('[data-pred]').textContent();
  assert.match(pred, /You'd reach 75\.0 kg around \w{3}, \d+ \w{3} \d{4}/);
  assert.match(pred, /At your plan \(lose 0\.5 kg a week, [\d,]+ kcal a day\)/);
  // Chart: weigh-ins, a trend line, the goal and the prediction
  assert.ok(await p.locator('.body-svg .d').count() >= 10);
  assert.equal(await p.locator('.body-svg .tl').count(), 1);
  assert.equal(await p.locator('.body-svg .goal').count(), 1);
  assert.equal(await p.locator('.body-svg .proj').count(), 1);
  await p.locator('[data-mk="bmi"]').click();
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.body-svg .band').count(), 1, 'healthy BMI band');
  await p.locator('[data-mk="fat"]').click();
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.body-svg .d').count(), 1, 'one body fat reading');
  // Suggested target matches the maths, and applies to the goals from today
  const want = await p.evaluate(async (kg) => (await import('./js/body.js')).suggestTargets({ sex: 'male', age: 40, heightCm: 180, activity: 'moderate', pace: -0.5 }, kg), trendKg);
  assert.equal(Number((await plan.locator('[data-sug-kcal]').textContent()).replace(/\D/g, '')), want.kcal);
  await plan.locator('[data-apply]').click();
  await p.waitForTimeout(600);
  const s = await p.evaluate(async () => (await import('./js/store.js')).getSettings());
  assert.deepEqual([s.kcal, s.protein, s.carbs, s.fat], [want.kcal, want.protein, want.carbs, want.fat]);
  assert.equal(await plan.locator('[data-apply]').textContent(), 'Your goals match this');
  // Stone and pounds
  await plan.locator('[data-u="st"]').click();
  await p.waitForTimeout(600);
  assert.match(await p.locator('[data-s-w]').textContent(), /^\d+ st [\d.]+ lb$/);
  assert.ok(await plan.locator('[data-ft]').isVisible());
  assert.equal(await plan.locator('[data-ft]').inputValue(), '5');
  assert.equal(await plan.locator('[data-in]').inputValue(), '11');
  await p.locator('[data-add]').click();
  await p.waitForTimeout(450);
  assert.ok(await top().locator('[data-st]').isVisible(), 'weigh-in in stone and pounds');
  await top().locator('[data-st]').fill('12');
  await top().locator('[data-lb]').fill('7');
  await top().locator('[data-save]').click();
  await p.waitForTimeout(600);
  const kg = (await p.evaluate(async () => (await import('./js/store.js')).getBody())).at(-1).weight;
  assert.ok(Math.abs(kg - 79.38) < 0.02, `12 st 7 lb = ${kg} kg`);
  // Edit and delete from the list (with undo)
  await p.locator('.result').first().click();
  await p.waitForTimeout(450);
  assert.equal(await top().locator('h2').textContent(), 'Edit weigh-in');
  const n = (await p.evaluate(async () => (await import('./js/store.js')).getBody())).length;
  await top().locator('[data-del]').click();
  await p.waitForTimeout(500);
  assert.equal((await p.evaluate(async () => (await import('./js/store.js')).getBody())).length, n - 1);
  await p.locator('#toast button').click();
  await p.waitForTimeout(500);
  assert.equal((await p.evaluate(async () => (await import('./js/store.js')).getBody())).length, n, 'undo puts it back');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  // Trends links to Body
  await p.goto(BASE + '#/trends');
  await p.waitForTimeout(800);
  assert.equal(await p.locator('a.body-link[href="#/body"]').count(), 1);
  await c.close();
});

await step('no JavaScript errors', async () => {
  assert.deepEqual(errors, []);
});

await browser.close();
server.close();
console.log(`\nAll ${passed} e2e checks passed.`);
