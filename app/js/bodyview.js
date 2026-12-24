// Body: weigh-ins (weight, optional body fat %), BMI, a weight chart with trend, goal and
// projection, predictions of when the goal is reached, and a suggested calorie and macro
// target from the profile (applied to the goals only when asked).
import { el, esc, $, $$, icons, openSheet, toast, todayKey, addDays, parseKey, swipeToDelete } from './ui.js';
import * as store from './store.js';
import { changed } from './sheets.js';
import { totals } from './nutrients.js';
import {
  fmtWeight, kgToStLb, stLbToKg, KG_PER_LB, bmi, bmiCategory, healthyRange, ACTIVITY, bmr, tdee, suggestTargets,
  weightTrend, weeklyRate, reachDate, rateFromIntake, projection, daysBetween,
} from './body.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (k) => { const d = parseKey(k); return `${d.getDate()} ${MON[d.getMonth()]}`; };
const longDate = (k) => parseKey(k).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const ageOf = (p) => (p.birthYear ? new Date().getFullYear() - p.birthYear : null);
const PACES = [
  { v: -1, label: 'Lose 1 kg a week' }, { v: -0.75, label: 'Lose 0.75 kg a week' }, { v: -0.5, label: 'Lose 0.5 kg a week' },
  { v: -0.25, label: 'Lose 0.25 kg a week' }, { v: 0, label: 'Keep my weight' }, { v: 0.25, label: 'Gain 0.25 kg a week' }, { v: 0.5, label: 'Gain 0.5 kg a week' },
];
const paceLabel = (v, units) => {
  if (!v) return 'keep my weight';
  const amt = units === 'st' ? `${Math.round((Math.abs(v) / KG_PER_LB) * 10) / 10} lb` : `${Math.abs(v)} kg`;
  return `${v < 0 ? 'lose' : 'gain'} ${amt} a week`;
};
const RANGES = [{ key: '1M', days: 30 }, { key: '3M', days: 91 }, { key: '6M', days: 182 }, { key: '1Y', days: 365 }, { key: 'All', days: null }];

// ---------- weigh-in sheet ----------
export async function openWeighIn({ date = todayKey(), entry = null } = {}) {
  const p = await store.getProfile();
  const st = p.units === 'st';
  const e = entry || (await store.getBody()).find((x) => x.date === date) || { date, weight: null, fat: null };
  const sl = e.weight ? kgToStLb(e.weight) : { st: '', lb: '' };
  const body = el(`
    <form>
      <label class="field"><span>Date</span><input class="input" type="date" data-date value="${esc(e.date)}" max="${todayKey()}"></label>
      ${st
        ? `<div class="field"><span class="field-l">Weight</span><div class="grid2">
             <label class="field"><span>Stone</span><input class="input big-input num" type="number" inputmode="numeric" min="0" step="1" data-st value="${sl.st}"></label>
             <label class="field"><span>Pounds</span><input class="input big-input num" type="number" inputmode="decimal" min="0" max="13.9" step="0.1" data-lb value="${sl.lb}"></label></div></div>`
        : `<label class="field"><span>Weight <i class="unit">(kg)</i></span><input class="input big-input num" type="number" inputmode="decimal" min="20" max="400" step="0.1" data-kg value="${e.weight ?? ''}" placeholder="e.g. 72.4"></label>`}
      <label class="field"><span>Body fat <i class="unit">(%, optional)</i></span><input class="input num" type="number" inputmode="decimal" min="2" max="70" step="0.1" data-fat value="${e.fat ?? ''}" placeholder="from smart scales or a body scan"></label>
      <p class="note" data-bmi></p>
    </form>`);
  const foot = el(`<div class="btns">${entry ? '<button class="btn danger" type="button" data-del>Delete</button>' : ''}<button class="btn go" type="button" data-save>Save</button></div>`);
  const sheet = openSheet({ title: entry ? 'Edit weigh-in' : 'Log weight', body, foot });
  const kg = () => (st ? ($(body, '[data-st]').value || $(body, '[data-lb]').value ? stLbToKg($(body, '[data-st]').value, $(body, '[data-lb]').value) : null) : Number($(body, '[data-kg]').value) || null);
  const showBmi = () => {
    const b = bmi(kg(), p.heightCm);
    $(body, '[data-bmi]').textContent = b ? `BMI ${b} · ${bmiCategory(b).label}` : p.heightCm ? '' : 'Add your height in “Your plan” to see your BMI.';
  };
  $$(body, 'input').forEach((i) => (i.oninput = showBmi));
  showBmi();
  setTimeout(() => $(body, st ? '[data-st]' : '[data-kg]')?.focus(), 350);
  $(foot, '[data-save]').onclick = async () => {
    const w = kg();
    const fat = Number($(body, '[data-fat]').value) || null;
    if (!w && !fat) return toast('Enter a weight');
    if (w && (w < 20 || w > 400)) return toast('That weight looks wrong');
    const d = $(body, '[data-date]').value || todayKey();
    if (entry && entry.date !== d) await store.deleteWeighIn(entry.date);
    await store.saveWeighIn({ date: d, weight: w ? Math.round(w * 100) / 100 : null, fat });
    changed();
    sheet.close();
    toast(w ? `Logged ${fmtWeight(w, p.units)}` : 'Logged body fat');
  };
  const del = $(foot, '[data-del]');
  if (del) del.onclick = async () => {
    await store.deleteWeighIn(entry.date);
    changed();
    sheet.close();
    toast('Weigh-in deleted', { label: 'Undo', run: async () => { await store.saveWeighIn(entry); changed(); } });
  };
}

// ---------- Today card ----------
export function bodyTodayCard() {
  const card = el(`
    <section class="card body-today" aria-label="Body">
      <div class="row">
        <a class="gut-link" href="#/body" aria-label="Open Body">
          <span class="gut-today-ic body-ic" aria-hidden="true">${scaleIcon}</span>
          <span style="min-width:0"><span class="gut-title">Body</span><span class="gut-sub" data-b-sub></span></span>
        </a>
        <button class="iconbtn add" type="button" data-b-add aria-label="Log weight">${icons.plus}</button>
      </div>
    </section>`);
  $(card, '[data-b-add]').onclick = () => openWeighIn();
  async function refresh() {
    const [list, p] = await Promise.all([store.getBody(), store.getProfile()]);
    const w = list.filter((x) => x.weight).at(-1);
    if (!w) { $(card, '[data-b-sub]').textContent = 'Track weight, BMI and body fat · tap + to log'; return; }
    const b = bmi(w.weight, p.heightCm);
    const when = w.date === todayKey() ? 'today' : w.date === addDays(todayKey(), -1) ? 'yesterday' : shortDate(w.date);
    $(card, '[data-b-sub]').innerHTML = `<b>${esc(fmtWeight(w.weight, p.units))}</b>${b ? ` · BMI ${b}` : ''} · weighed ${esc(when)}`;
  }
  return { el: card, refresh };
}
const scaleIcon = '<svg viewBox="0 0 48 48" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="30" height="30" rx="8"/><path d="M17 20a7 7 0 0 1 14 0z"/><path d="M24 20l2.5-3.5"/></g></svg>';

// ---------- Body page ----------
export function mountBody(view) {
  view.innerHTML = '';
  let range = '3M', metric = 'weight';
  try { range = localStorage.getItem('pithos-body-range') || '3M'; } catch { /* private mode */ }
  const top = el(`
    <div class="meal-top">
      <a class="iconbtn" href="#/trends" data-back aria-label="Back">${icons.back}</a>
      <div style="min-width:0;flex:1"><h1 class="title">Body</h1><div class="muted">Weight, BMI, body fat and your plan</div></div>
      <button class="iconbtn add" type="button" data-add aria-label="Log weight">${icons.plus}</button>
    </div>`);
  $(top, '[data-back]').onclick = (ev) => { if (window.__prevRoute) { ev.preventDefault(); history.back(); } };
  $(top, '[data-add]').onclick = () => openWeighIn();

  const stats = el(`<section class="body-stats" aria-label="Now">
      <div><span class="eyebrow">Weight</span><b class="num" data-s-w>—</b><small data-s-w2></small></div>
      <div><span class="eyebrow">BMI</span><b class="num" data-s-bmi>—</b><small data-s-bmi2></small></div>
      <div><span class="eyebrow">Body fat</span><b class="num" data-s-fat>—</b><small data-s-fat2></small></div>
    </section>`);

  const chart = el(`<section class="tr-card body-chart" aria-label="Chart">
      <div class="seg" role="tablist" data-metric>
        <button role="tab" type="button" data-mk="weight">Weight</button><button role="tab" type="button" data-mk="bmi">BMI</button><button role="tab" type="button" data-mk="fat">Body fat</button>
      </div>
      <div class="tr-chart" data-chart></div>
      <div class="seg" role="tablist" data-range>${RANGES.map((r) => `<button role="tab" type="button" data-r="${r.key}">${r.key}</button>`).join('')}</div>
      <div class="tr-legend body-legend" data-legend></div>
    </section>`);

  const predict = el(`<section class="card" aria-label="Predictions"><div class="eyebrow">Predictions</div><div data-pred></div></section>`);
  const plan = el(`<section class="card body-plan" aria-label="Your plan"><div class="eyebrow">Your plan</div><div data-plan></div></section>`);
  const hist = el(`<section class="card" aria-label="Weigh-ins"><div class="eyebrow">Weigh-ins</div><div class="mtable" data-list></div></section>`);
  view.append(top, stats, chart, predict, plan, hist);

  $$(chart, '[data-mk]').forEach((b) => (b.onclick = () => { metric = b.dataset.mk; refresh(); }));
  $$(chart, '[data-r]').forEach((b) => (b.onclick = () => { range = b.dataset.r; try { localStorage.setItem('pithos-body-range', range); } catch { /* private mode */ } refresh(); }));

  async function refresh() {
    const [list, p, settings] = await Promise.all([store.getBody(), store.getProfile(), store.getSettings()]);
    const today = todayKey();
    const weights = weightTrend(list);
    const last = weights.at(-1) || null;
    const now = last ? last.trend : null;
    const units = p.units;

    // Now
    $(stats, '[data-s-w]').textContent = last ? fmtWeight(now, units) : '—';
    $(stats, '[data-s-w2]').textContent = last ? (Math.abs(last.weight - now) >= 0.05 ? `trend · last ${fmtWeight(last.weight, units)}` : 'trend') : 'not logged yet';
    const b = bmi(now, p.heightCm);
    $(stats, '[data-s-bmi]').textContent = b ?? '—';
    $(stats, '[data-s-bmi2]').textContent = b ? bmiCategory(b).label : p.heightCm ? '' : 'add your height';
    $(stats, '[data-s-bmi]').dataset.cat = b ? bmiCategory(b).key : '';
    const fats = list.filter((x) => x.fat);
    const lf = fats.at(-1);
    $(stats, '[data-s-fat]').textContent = lf ? `${lf.fat}%` : '—';
    $(stats, '[data-s-fat2]').textContent = lf ? (lf.date === today ? 'today' : shortDate(lf.date)) : 'optional';

    // Rates and predictions
    const rate = weeklyRate(weights, today);
    const sug = now ? suggestTargets({ ...p, age: ageOf(p) }, now) : null;
    const burn = now ? tdee({ ...p, age: ageOf(p) }, now) : null;
    const from = addDays(today, -14);
    const recent = [];
    for (let d = from; d < today; d = addDays(d, 1)) recent.push(d);
    const days = await Promise.all(recent.map((d) => store.entriesFor(d)));
    const logged = days.filter((x) => x.length);
    const avgKcal = logged.length ? logged.reduce((s, x) => s + totals(x).kcal.value, 0) / logged.length : null;
    const intakeRate = logged.length >= 5 ? rateFromIntake(avgKcal, burn) : null;
    const goalW = p.goalWeight;
    const lines = [];
    const reach = (r) => {
      if (!goalW || now === null) return '';
      const d = reachDate(now, goalW, r, today);
      return d ? ` You'd reach ${esc(fmtWeight(goalW, units))} around <b>${esc(longDate(d))}</b>.` : r ? ` At this rate you won't reach ${esc(fmtWeight(goalW, units))}.` : '';
    };
    if (!last) lines.push('Log your weight a few times a week to see your trend and predictions.');
    else {
      lines.push(rate === null
        ? 'Your trend shows once you have weigh-ins spread over at least a week.'
        : `<b>Your trend:</b> ${esc(fmtWeight(rate, units, { signed: true }))} a week over the last 4 weeks.${reach(rate)}`);
      if (sug && p.pace !== null) lines.push(`<b>At your plan</b> (${esc(paceLabel(sug.pace, units))}, ${sug.kcal.toLocaleString('en-GB')} kcal a day):${reach(sug.pace) || ' that keeps you where you are.'}`);
      if (intakeRate !== null) lines.push(`<b>Eating like the last 2 weeks</b> (${Math.round(avgKcal).toLocaleString('en-GB')} kcal a day on ${logged.length} logged days): about ${esc(fmtWeight(intakeRate, units, { signed: true }))} a week.${reach(intakeRate)}`);
      else if (burn) lines.push('Log your food on at least 5 of the last 14 days to see a prediction from what you eat.');
      if (!goalW) lines.push('Set a goal weight in “Your plan” to see when you’ll reach it.');
    }
    $(predict, '[data-pred]').innerHTML = lines.map((l) => `<p class="note">${l}</p>`).join('');

    // Chart
    $$(chart, '[data-mk]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.mk === metric)));
    $$(chart, '[data-r]').forEach((x) => x.setAttribute('aria-selected', String(x.dataset.r === range)));
    const days0 = RANGES.find((r) => r.key === range).days;
    const start = days0 ? addDays(today, -(days0 - 1)) : (list[0]?.date || today);
    const proj = metric === 'weight' && goalW && now !== null && rate !== null ? projection(now, goalW, rate, today, Math.max(30, Math.round((days0 || 365) / 2))) : [];
    drawBody($(chart, '[data-chart]'), { list, weights, metric, start, end: proj.at(-1)?.date || today, today, units, heightCm: p.heightCm, goalW, proj });
    $(chart, '[data-legend]').innerHTML = metric === 'weight'
      ? `<span><i class="lg-dot"></i>Weigh-ins</span><span><i class="lg-line"></i>Trend</span>${goalW ? '<span><i class="lg-goal"></i>Goal</span>' : ''}${proj.length ? '<span><i class="lg-proj"></i>Prediction</span>' : ''}`
      : metric === 'bmi' ? '<span><i class="lg-line"></i>BMI</span><span><i class="lg-goal"></i>Healthy 18.5–24.9</span>' : '<span><i class="lg-line"></i>Body fat %</span>';

    // Plan
    renderPlan(p, now, settings, sug);

    // Weigh-ins
    const box = $(hist, '[data-list]');
    box.innerHTML = '';
    if (!list.length) box.innerHTML = '<p class="empty">No weigh-ins yet.</p>';
    for (const e of [...list].reverse().slice(0, 60)) {
      const row = el(`<button class="result" type="button"><span style="flex:1;min-width:0"><b>${esc(longDate(e.date))}</b></span><span class="num">${e.weight ? esc(fmtWeight(e.weight, units)) : ''}${e.fat ? ` · ${e.fat}%` : ''}</span></button>`);
      row.onclick = () => openWeighIn({ entry: e });
      box.appendChild(swipeToDelete(row, { onDelete: async () => { await store.deleteWeighIn(e.date); changed(); toast('Weigh-in deleted', { label: 'Undo', run: async () => { await store.saveWeighIn(e); changed(); } }); } }));
    }
  }

  function renderPlan(p, now, settings, sug) {
    const st = p.units === 'st';
    const age = ageOf(p);
    const ftIn = p.heightCm ? { ft: Math.floor(p.heightCm / 30.48), inch: Math.round((p.heightCm / 2.54) % 12) } : { ft: '', inch: '' };
    const goal = p.goalWeight ? (st ? kgToStLb(p.goalWeight) : p.goalWeight) : null;
    const box = $(plan, '[data-plan]');
    box.innerHTML = `
      <div class="seg" role="radiogroup" data-units><button type="button" role="radio" data-u="kg" aria-checked="${!st}">kg and cm</button><button type="button" role="radio" data-u="st" aria-checked="${st}">st, lb, ft and in</button></div>
      <div class="seg" role="radiogroup" data-sex><button type="button" role="radio" data-sx="female" aria-checked="${p.sex === 'female'}">Female</button><button type="button" role="radio" data-sx="male" aria-checked="${p.sex === 'male'}">Male</button></div>
      <div class="grid2">
        <label class="field"><span>Age</span><input class="input num" type="number" inputmode="numeric" min="13" max="110" data-age value="${age ?? ''}"></label>
        ${st
          ? `<div class="field"><span class="field-l">Height</span><div class="grid2"><input class="input num" type="number" inputmode="numeric" min="3" max="8" data-ft value="${ftIn.ft}" placeholder="ft" aria-label="Feet"><input class="input num" type="number" inputmode="numeric" min="0" max="11" data-in value="${ftIn.inch}" placeholder="in" aria-label="Inches"></div></div>`
          : `<label class="field"><span>Height <i class="unit">(cm)</i></span><input class="input num" type="number" inputmode="numeric" min="100" max="250" data-cm value="${p.heightCm ?? ''}"></label>`}
      </div>
      <label class="field"><span>How active you are</span><select class="input" data-act>${ACTIVITY.map((a) => `<option value="${a.key}"${a.key === p.activity ? ' selected' : ''}>${esc(a.label)} (${esc(a.note)})</option>`).join('')}</select></label>
      <div class="grid2">
        ${st
          ? `<div class="field"><span class="field-l">Goal weight</span><div class="grid2"><input class="input num" type="number" inputmode="numeric" data-gst value="${goal?.st ?? ''}" placeholder="st" aria-label="Goal stone"><input class="input num" type="number" inputmode="decimal" step="0.1" data-glb value="${goal?.lb ?? ''}" placeholder="lb" aria-label="Goal pounds"></div></div>`
          : `<label class="field"><span>Goal weight <i class="unit">(kg)</i></span><input class="input num" type="number" inputmode="decimal" step="0.1" data-gkg value="${goal ?? ''}"></label>`}
      </div>
      <div>
        <label class="field"><span>Pace</span><select class="input" data-pace>${PACES.map((x) => `<option value="${x.v}"${x.v === Number(p.pace) ? ' selected' : ''}>${esc(st ? paceLabel(x.v, 'st').replace(/^./, (c) => c.toUpperCase()) : x.label)}</option>`).join('')}</select></label>
      </div>
      <div class="plan-out" data-out></div>`;
    const out = $(box, '[data-out]');
    const h = healthyRange(p.heightCm);
    if (!now) out.innerHTML = '<p class="note">Log your weight to get a suggested target.</p>';
    else if (!sug) out.innerHTML = '<p class="note">Fill in your sex, age and height to get a suggested target.</p>';
    else {
      const cur = { kcal: settings.kcal, protein: settings.protein, carbs: settings.carbs, fat: settings.fat };
      const same = ['kcal', 'protein', 'carbs', 'fat'].every((k) => Math.round(cur[k]) === sug[k]);
      out.innerHTML = `
        <div class="kv"><span>Resting burn</span><b class="num">${bmr({ ...p, age }, now).toLocaleString('en-GB')} kcal</b></div>
        <div class="kv"><span>Everyday burn (with activity)</span><b class="num">${sug.burn.toLocaleString('en-GB')} kcal</b></div>
        ${h ? `<div class="kv"><span>Healthy weight for your height</span><b class="num">${esc(fmtWeight(h[0], p.units))} – ${esc(fmtWeight(h[1], p.units))}</b></div>` : ''}
        <div class="plan-sug">
          <div class="eyebrow">Suggested daily target</div>
          <div class="plan-kcal num"><b data-sug-kcal>${sug.kcal.toLocaleString('en-GB')}</b> kcal</div>
          <div class="plan-macros num"><span>Protein <b>${sug.protein} g</b></span><span>Carbs <b>${sug.carbs} g</b></span><span>Fat <b>${sug.fat} g</b></span></div>
          <p class="note">Now: ${Math.round(cur.kcal).toLocaleString('en-GB')} kcal · P ${cur.protein} g · C ${cur.carbs} g · F ${cur.fat} g${sug.atFloor ? `. Kept at ${sug.kcal.toLocaleString('en-GB')} kcal, the lowest suggested without medical advice, so you'd ${esc(paceLabel(Math.round(sug.pace * 100) / 100, p.units))}.` : ''}</p>
          <button class="btn go block" type="button" data-apply ${same ? 'disabled' : ''}>${same ? 'Your goals match this' : 'Use these as my goals'}</button>
        </div>
        <p class="note">An estimate from the Mifflin–St Jeor formula. Everyone is different: watch your trend for a few weeks and adjust.</p>`;
      $(out, '[data-apply]').onclick = async () => {
        const s = await store.getSettings();
        Object.assign(s, { kcal: sug.kcal, protein: sug.protein, carbs: sug.carbs, fat: sug.fat });
        await store.saveSettings(s);
        changed();
        toast('Goals updated from today');
        refresh();
      };
    }
    // Saving the profile on any change
    const save = async (patch) => { await store.saveProfile({ ...(await store.getProfile()), ...patch }); refresh(); };
    $$(box, '[data-u]').forEach((x) => (x.onclick = () => save({ units: x.dataset.u })));
    $$(box, '[data-sx]').forEach((x) => (x.onclick = () => save({ sex: x.dataset.sx })));
    $(box, '[data-age]').onchange = (e) => { const a = Number(e.target.value); save({ birthYear: a ? new Date().getFullYear() - a : null }); };
    if (st) {
      const hgt = () => { const ft = Number($(box, '[data-ft]').value) || 0, inch = Number($(box, '[data-in]').value) || 0; save({ heightCm: ft || inch ? Math.round((ft * 12 + inch) * 2.54) : null }); };
      $(box, '[data-ft]').onchange = hgt; $(box, '[data-in]').onchange = hgt;
      const g = () => { const s0 = $(box, '[data-gst]').value, l0 = $(box, '[data-glb]').value; save({ goalWeight: s0 || l0 ? Math.round(stLbToKg(s0, l0) * 10) / 10 : null }); };
      $(box, '[data-gst]').onchange = g; $(box, '[data-glb]').onchange = g;
    } else {
      $(box, '[data-cm]').onchange = (e) => save({ heightCm: Number(e.target.value) || null });
      $(box, '[data-gkg]').onchange = (e) => save({ goalWeight: Number(e.target.value) || null });
    }
    $(box, '[data-act]').onchange = (e) => save({ activity: e.target.value });
    $(box, '[data-pace]').onchange = (e) => save({ pace: Number(e.target.value) });
  }

  refresh();
  return { refresh };
}

// ---------- chart ----------
function drawBody(box, { list, weights, metric, start, end, today, units, heightCm, goalW, proj }) {
  const W = Math.max(280, Math.round(box.clientWidth || 340));
  const H = 210, padR = 46, padT = 12, padB = 24;
  const cw = W - padR, ch = H - padT - padB;
  const span = Math.max(1, daysBetween(start, end));
  const x = (d) => (daysBetween(start, d) / span) * cw;
  const inRange = (d) => d >= start && d <= end;
  const toUnit = (kg) => (units === 'st' ? kg / KG_PER_LB : kg); // st charts in pounds
  let pts = [], line = [], goalV = null, band = null, unitLabel = '';
  if (metric === 'weight') {
    pts = weights.filter((p) => inRange(p.date)).map((p) => [p.date, toUnit(p.weight)]);
    line = weights.filter((p) => inRange(p.date)).map((p) => [p.date, toUnit(p.trend)]);
    goalV = goalW ? toUnit(goalW) : null;
    unitLabel = units === 'st' ? 'lb' : 'kg';
  } else if (metric === 'bmi') {
    line = weights.filter((p) => inRange(p.date) && heightCm).map((p) => [p.date, bmi(p.trend, heightCm)]);
    band = [18.5, 24.9];
  } else {
    line = list.filter((p) => p.fat && inRange(p.date)).map((p) => [p.date, p.fat]);
    pts = line;
    unitLabel = '%';
  }
  const pr = (proj || []).map((p) => [p.date, toUnit(p.weight)]);
  const vals = [...pts, ...line, ...pr].map((p) => p[1]).concat(goalV ?? [], band ?? []);
  if (!line.length && !pts.length) {
    box.innerHTML = `<p class="body-empty">${metric === 'bmi' && !heightCm ? 'Add your height in “Your plan” to see your BMI.' : metric === 'fat' ? 'No body fat logged yet. Add it when you log your weight.' : 'No weigh-ins in this period yet.'}</p>`;
    return;
  }
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(0.5, (hi - lo) * 0.12);
  lo -= pad; hi += pad;
  const step = niceStep(hi - lo);
  lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
  const y = (v) => padT + ch - ((v - lo) / (hi - lo)) * ch;
  const grid = [];
  for (let v = lo; v <= hi + 1e-9; v += step) grid.push(`<line class="g" x1="0" x2="${cw}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="yl" x="${W - 4}" y="${(y(v) + 4).toFixed(1)}">${Math.round(v * 10) / 10}</text>`);
  const path = (arr) => arr.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(' ');
  const dots = pts.map((p) => `<circle class="d" cx="${x(p[0]).toFixed(1)}" cy="${y(p[1]).toFixed(1)}" r="2.6"/>`).join('');
  const goal = goalV !== null ? `<line class="goal" x1="0" x2="${cw}" y1="${y(goalV).toFixed(1)}" y2="${y(goalV).toFixed(1)}"/>` : '';
  const bandEl = band ? `<rect class="band" x="0" width="${cw}" y="${y(band[1]).toFixed(1)}" height="${(y(band[0]) - y(band[1])).toFixed(1)}"/>` : '';
  const todayX = end > today ? `<line class="now" x1="${x(today).toFixed(1)}" x2="${x(today).toFixed(1)}" y1="${padT}" y2="${padT + ch}"/>` : '';
  const labels = [start, ...(span > 60 ? [addDays(start, Math.round(span / 2))] : []), end > today ? today : null, end].filter(Boolean)
    .filter((d, i, a) => a.indexOf(d) === i)
    .map((d) => `<text class="xl" x="${Math.min(cw - 18, Math.max(18, x(d))).toFixed(1)}" y="${H - 6}">${d === today ? 'Today' : shortDate(d)}</text>`).join('');
  box.innerHTML = `<svg class="tr-svg body-svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${metric === 'weight' ? `Weight in ${unitLabel}` : metric === 'bmi' ? 'BMI' : 'Body fat %'}">
    <g>${grid.join('')}</g>${bandEl}${goal}${todayX}
    ${line.length > 1 ? `<path class="tl" d="${path(line)}"/>` : ''}
    ${pr.length > 1 ? `<path class="proj" d="${path(pr)}"/>` : ''}
    ${dots}<g>${labels}</g></svg>`;
}
function niceStep(span) {
  const raw = span / 4;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
