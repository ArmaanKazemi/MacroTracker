// Home screen: calorie gauge, macro cards, water, meals.
import { el, esc, $, $$, icons, animateNumber, setFill, limitStatus, dateSwitcher, toast, round1, swipeToDelete } from './ui.js';
import { MEALS, MACROS, SUBS, MEAL_SHARE, totals, scale, fmt } from './nutrients.js';
import * as store from './store.js';
import * as fooddb from './fooddb.js';
import { openAddFood, openFoodDetail, changed } from './sheets.js';
import { openSheet } from './ui.js';
import * as health from './health.js';
import { mealIcons, hydriaSvg, HYDRIA_H, playSpill } from './art.js';
import { supplementsCard } from './supplements.js';
import { medsCard } from './medsview.js';
import { bodyTodayCard } from './bodyview.js';
import { healthConnectDay, isAndroidApp, healthConnectStatus, sendDay, canCheck, checkDay, openHealthConnect, appVersion } from './samsung.js';
import { gutTodayCard } from './gutview.js';
import { planTodayCard } from './plannerview.js';

// Calorie ring: a full circle drawn from the top, with a faint dotted halo.
const RING = 'M110 18 a92 92 0 1 1 -0.01 0';

// Suggested share of the calorie goal per meal.

const sectionHead = (label) => el(`<div class="section-h"><span>${label}</span></div>`);

// Which meal cards are collapsed (remembered on this device).
const COLLAPSE_KEY = 'pithos-collapsed';
function collapsed() {
  try { return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]')); } catch { return new Set(); }
}
function saveCollapsed(set) {
  try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...set])); } catch { /* private mode */ }
}
function applyCollapse(card, key, count) {
  const shut = count > 0 && collapsed().has(key);
  card.classList.toggle('collapsed', shut);
  const t = $(card, '[data-toggle]');
  t.hidden = !count;
  t.setAttribute('aria-expanded', String(!shut));
  $(card, '[data-count]')?.toggleAttribute('hidden', !shut);
}

export function mountToday(view, state) {
  view.innerHTML = '';

  const hero = el(`
    <section class="hero" aria-label="Calories">
      <div class="datebar" data-datebar></div>
      <div class="cal-wrap">
      <div class="photo-glow" aria-hidden="true"></div>
      <div class="cal-card photo">
        <div class="photo-bg" aria-hidden="true"><i></i></div>
        <div class="cal-ring">
          <svg viewBox="0 0 220 220" aria-hidden="true">
            <circle class="ring-halo" cx="110" cy="110" r="104" pathLength="100"/>
            <path class="ring-track" d="${RING}"/>
            <path class="arc-bar c-green" d="${RING}" pathLength="100" stroke-dasharray="100 100" stroke-dashoffset="100"/>
          </svg>
          <div class="ring-center">
            <div class="eyebrow" data-remaining-label>Remaining</div>
            <div class="cal-big num" data-remaining>0</div>
            <div class="cal-sub num">of <span data-goal>0</span> kcal</div>
          </div>
        </div>
        <div class="cal-row num">
          <div><span class="eyebrow">Eaten</span><b data-eaten>0</b></div>
          <div><span class="eyebrow">Of goal</span><b data-pct>0%</b></div>
        </div>
      </div>
      </div>
    </section>`);
  view.appendChild(hero);

  const macroCard = el(`<section class="macro-grid" aria-label="Macros">${MACROS.map((m) => `
    <div class="macro" data-macro="${m.key}">
      <div class="macro-name">${m.label}</div>
      <div class="macro-val num"><b data-v>0</b><span>/<span data-g>0</span>g</span></div>
      <div class="track thin"><div class="fill"></div></div>
      ${SUBS.filter((s) => s.parent === m.key).map((s) => `<div class="macro-sub" data-sub="${s.key}"><div class="ms-l">${s.of}</div><div class="ms-v num"><b data-v>0</b>/<span data-g>0</span>g</div></div>`).join('')}
    </div>`).join('')}</section>`);
  view.appendChild(macroCard);

  // Water, supplements and medications share one card: swipe (or tap the tabs) between the pages.
  const dailyHead = sectionHead('Water, supplements & meds');
  const daily = el(`
    <section class="card daily" aria-label="Water, supplements and medications">
      <div class="seg daily-tabs" role="tablist">
        <button role="tab" type="button" data-page="0">Water</button>
        <button role="tab" type="button" data-page="1">Supplements <span class="daily-badge" data-supp-badge></span></button>
        <button role="tab" type="button" data-page="2">Medications <span class="daily-badge" data-med-badge></span></button>
      </div>
      <div class="daily-track"></div>
      <div class="daily-dots" aria-hidden="true"><i></i><i></i><i></i></div>
    </section>`);
  const water = el(`
    <div class="daily-page" aria-label="Water">
      <div class="water">
        <div class="glass">${hydriaSvg()}</div>
        <div class="water-info">
          <div class="water-big num"><span data-wv>0</span><small> / <span data-wg></span> L</small></div>
          <div class="muted small" data-wleft></div>
          <div class="chips">
            <button class="chip primary" type="button" data-add="250">+250 ml</button>
            <button class="chip primary" type="button" data-add="500">+500 ml</button>
            <button class="chip" type="button" data-custom>Custom</button>
            <button class="chip" type="button" data-undo aria-label="Undo last water entry">Undo</button>
          </div>
        </div>
      </div>
    </div>`);
  let lastWaterMl = null;
  const supps = supplementsCard(() => state.date);
  const track = $(daily, '.daily-track');
  const meds = medsCard(() => state.date);
  track.append(water, supps.el, meds.el);
  const PAGE_KEY = 'pithos-daily-page';
  const showPage = (i, smooth = true) => track.scrollTo({ left: i * track.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  const markPage = () => {
    const i = Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    daily.querySelectorAll('[data-page]').forEach((b) => b.setAttribute('aria-selected', String(Number(b.dataset.page) === i)));
    daily.querySelectorAll('.daily-dots i').forEach((d, j) => d.classList.toggle('on', j === i));
    try { localStorage.setItem(PAGE_KEY, String(i)); } catch { /* private mode */ }
  };
  daily.querySelectorAll('[data-page]').forEach((b) => (b.onclick = () => showPage(Number(b.dataset.page))));
  track.addEventListener('scroll', () => requestAnimationFrame(markPage), { passive: true });
  requestAnimationFrame(() => {
    let start = 0;
    try { start = Number(localStorage.getItem(PAGE_KEY)) || 0; } catch { /* private mode */ }
    showPage(start, false);
    markPage();
  });

  const healthCard = el(`
    <section class="card" aria-label="Apple Health" hidden>
      <div class="row">
        <div style="flex:1;min-width:0"><div class="eyebrow">Apple Health</div><div class="small muted" data-hstatus style="margin-top:4px"></div></div>
        <button class="chip primary" type="button" data-hsend>Send to Health</button>
      </div>
      <p class="note" data-hwarn hidden></p>
      <button class="btn sm link" type="button" data-hundo hidden>Didn't arrive? Mark as not sent</button>
    </section>`);

  view.appendChild(sectionHead('Meals'));
  const mealsBox = el('<div></div>');
  view.appendChild(mealsBox);
  // Supplements (and anything else outside the four meals) still count towards the
  // day's totals; this line shows what they add so the meals plus it equal "Eaten".
  const extraLine = el(`<button class="extra-line" type="button" hidden><span class="extra-l" data-extra-l>Supplements</span><span class="num" data-extra-v></span>${icons.next}</button>`);
  view.appendChild(extraLine);
  extraLine.onclick = () => { daily.scrollIntoView({ behavior: 'smooth', block: 'center' }); showPage(1); };
  // Below the meals: water & supplements, then the Apple Health card.
  // Then the Gut log row, then Apple Health.
  const gut = gutTodayCard(() => state.date);
  const bodyRow = bodyTodayCard();
  // Samsung Health (Pithos for Android only): sends the day's meals and water to Health Connect.
  const SENT_KEY = 'pithos-samsung-sent';
  const sentLog = () => { try { return JSON.parse(localStorage.getItem(SENT_KEY) || '{}'); } catch { return {}; } };
  const samsungCard = el(`
    <section class="card" aria-label="Samsung Health" data-samsung hidden>
      <div class="row">
        <div style="flex:1;min-width:0"><div class="eyebrow">Samsung Health</div><div class="small muted" data-sstatus style="margin-top:4px"></div></div>
        <button class="chip primary" type="button" data-ssend>Send to Samsung Health</button>
      </div>
      <div class="btns s-tools" data-stools hidden><button class="btn sm" type="button" data-scheck>Check Health Connect</button><button class="btn sm" type="button" data-sopen>Open Health Connect</button></div>
      <p class="note" data-shelp hidden>The first time, allow Pithos to write nutrition and water in Health Connect. Then in Samsung Health open Settings, Health Connect, and let Samsung Health read Nutrition and Water. Sending a day again updates it rather than adding it twice.</p>
    </section>`);
  view.append(dailyHead, daily, bodyRow.el, gut.el, healthCard, samsungCard);
  // Today's plan (planned meals, and in the evening tomorrow's prep) sits above the meals.
  const planCard = planTodayCard(() => state.date);
  mealsBox.before(planCard.el);
  for (const m of MEALS) {
    const card = el(`
      <section class="card meal" data-meal="${m.key}" aria-label="${m.label}">
        <div class="meal-head">
          <a class="meal-link" href="#/meal?m=${m.key}" data-open aria-label="Open ${m.label}">
            <div class="meal-icon">${mealIcons[m.key]}</div>
            <div style="flex:1;min-width:0"><div class="meal-title">${m.label}</div><div class="meal-sub num" data-sub></div></div>
          </a>
          <button class="iconbtn chev" type="button" data-toggle aria-label="Show or hide ${m.label} foods" hidden>${icons.next}</button>
          <button class="iconbtn add" type="button" data-add aria-label="Add food to ${m.label}">${icons.plus}</button>
        </div>
        <div class="items-wrap"><div class="items" data-items></div></div>
      </section>`);
    $(card, '[data-add]').onclick = () => openAddFood({ date: state.date, meal: m.key });
    $(card, '[data-toggle]').onclick = () => {
      const c = collapsed();
      c.has(m.key) ? c.delete(m.key) : c.add(m.key);
      saveCollapsed(c);
      applyCollapse(card, m.key, card.dataset.count | 0);
    };
    mealsBox.appendChild(card);
  }

  // Water actions
  let waterBusy = false;
  const addWater = async (ml) => {
    if (waterBusy || !(ml > 0)) return;
    waterBusy = true;
    await store.addWater(state.date, ml);
    waterBusy = false;
    navigator.vibrate?.(15);
    const g = $(water, '.glass');
    g.classList.remove('bump'); void g.offsetWidth; g.classList.add('bump');
    changed();
  };
  $$(water, '[data-add]').forEach((b) => (b.onclick = () => addWater(Number(b.dataset.add))));
  $(water, '[data-undo]').onclick = async () => {
    const list = (await store.waterFor(state.date)).sort((a, b) => b.ts - a.ts);
    if (!list.length) return;
    await store.deleteWater(list[0].id);
    toast(`Removed ${list[0].ml} ml`);
    changed();
  };
  $(water, '[data-custom]').onclick = () => {
    const body = el(`<form><label class="field"><span>Amount (ml)</span><input class="input big-input num" type="number" inputmode="numeric" min="1" step="1" value="330"></label>
      <div class="chips">${[150, 330, 750, 1000].map((v) => `<button type="button" class="chip" data-v="${v}">${v} ml</button>`).join('')}</div></form>`);
    const s = openSheet({ title: 'Add water', body, foot: '<div class="btns"><button class="btn go" data-ok>Add</button></div>' });
    const input = $(body, 'input');
    $$(body, '[data-v]').forEach((b) => (b.onclick = () => (input.value = b.dataset.v)));
    const go = () => { const v = Number(input.value); if (v > 0) { addWater(v); s.close(); } };
    $(s.el, '[data-ok]').onclick = go;
    body.onsubmit = (e) => { e.preventDefault(); go(); };
  };

  $(healthCard, '[data-hsend]').onclick = async () => {
    const p = await health.pending(state.date);
    if (!p.any) return toast('Nothing new to send');
    const parts = [['kcal', 'kcal'], ['protein', 'g protein'], ['carbs', 'g carbs'], ['fat', 'g fat'], ['water', 'ml water']]
      .filter(([k]) => p.delta[k] > 0).map(([k, u]) => `${Math.round(p.delta[k]).toLocaleString('en-GB')} ${u}`);
    toast(`Sending ${parts.join(', ') || 'micronutrients'}…`);
    setTimeout(() => health.send(state.date).then(() => refreshHealth()), 350);
  };
  $(healthCard, '[data-hundo]').onclick = async () => {
    if (await health.undoLastSend()) toast('Marked as not sent — tap Send to try again');
    refreshHealth();
  };

  async function refreshSamsung() {
    samsungCard.hidden = !isAndroidApp();
    if (samsungCard.hidden) return;
    const st = healthConnectStatus();
    const sent = sentLog()[state.date];
    const [entries, waterList] = await Promise.all([store.entriesFor(state.date), store.waterFor(state.date)]);
    const lastChange = Math.max(0, ...entries.map((e) => e.ts || 0), ...waterList.map((w) => w.ts || 0));
    const when = sent ? new Date(sent).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null;
    $(samsungCard, '[data-sstatus]').textContent = st === 'unavailable' ? "Health Connect isn't available on this phone."
      : !entries.length && !waterList.length ? 'Nothing logged to send yet'
        : !sent ? 'Not sent yet' : lastChange > sent ? `Changed since you sent it at ${when}` : `Up to date · sent at ${when}`;
    $(samsungCard, '[data-shelp]').hidden = !!Object.keys(sentLog()).length;
    $(samsungCard, '[data-stools]').hidden = !canCheck();
    $(samsungCard, '[data-ssend]').disabled = st === 'unavailable' || (!entries.length && !waterList.length && !sent);
  }
  $(samsungCard, '[data-ssend]').onclick = async () => {
    const btn = $(samsungCard, '[data-ssend]');
    btn.disabled = true;
    const [entries, waterList] = await Promise.all([store.entriesFor(state.date), store.waterFor(state.date)]);
    const day = healthConnectDay(state.date, entries, waterList.reduce((s, w) => s + w.ml, 0));
    toast('Sending to Samsung Health…');
    const r = await sendDay(day);
    if (r.ok) {
      const log = sentLog();
      log[state.date] = Date.now();
      try { localStorage.setItem(SENT_KEY, JSON.stringify(log)); } catch { /* private mode */ }
      toast('Sent to Samsung Health');
    } else toast(r.message || 'Could not send to Samsung Health');
    btn.disabled = false;
    refreshSamsung();
  };

  $(samsungCard, '[data-sopen]').onclick = () => openHealthConnect();
  $(samsungCard, '[data-scheck]').onclick = async () => {
    const r = await checkDay(state.date);
    const [entries, waterList] = await Promise.all([store.entriesFor(state.date), store.waterFor(state.date)]);
    const day = healthConnectDay(state.date, entries, waterList.reduce((s, w) => s + w.ml, 0));
    const want = day.meals.filter((x) => x.has);
    const n0 = (v) => Math.round(v || 0).toLocaleString('en-GB');
    const body = el('<div></div>');
    if (!r.ok) {
      body.innerHTML = `<p class="note">${esc(r.message || "Couldn't read Health Connect.")}</p>`;
    } else {
      const got = r.meals || [];
      const rows = want.map((w) => {
        const h = got.find((g) => g.name === w.label);
        const ok = h && Math.abs((h.kcal || 0) - (w.n.kcal || 0)) < 1;
        return `<div class="kv"><span>${esc(w.label)}</span><b>${h ? `${n0(h.kcal)} kcal${ok ? '' : ` <span class="c-red">(Pithos has ${n0(w.n.kcal)})</span>`}` : '<span class="c-red">missing</span>'}</b></div>`;
      });
      for (const g of got) if (!want.some((w) => w.label === g.name)) rows.push(`<div class="kv"><span>${esc(g.name || 'Food')}</span><b>${n0(g.kcal)} kcal <span class="c-red">(not in Pithos)</span></b></div>`);
      const waterOk = Math.abs((r.waterMl || 0) - day.waterMl) < 1;
      rows.push(`<div class="kv"><span>Water</span><b>${n0(r.waterMl)} ml${waterOk ? '' : ` <span class="c-red">(Pithos has ${n0(day.waterMl)} ml)</span>`}</b></div>`);
      const allOk = want.every((w) => { const h = got.find((g) => g.name === w.label); return h && Math.abs((h.kcal || 0) - (w.n.kcal || 0)) < 1; }) && waterOk;
      body.innerHTML = `<p class="note" style="margin-top:0">What Pithos has stored in Health Connect for this day:</p>${rows.join('')}
        <p class="note">${allOk
          ? 'Everything is in Health Connect. If Samsung Health doesn\'t show it, Samsung Health hasn\'t read it yet: in Samsung Health open Settings, then Health Connect, and allow it to read Nutrition and Water. It can take a while to sync.'
          : 'Some of it isn\'t in Health Connect yet. Tap Send to Samsung Health again, then check again.'}</p>
        <p class="note">Pithos for Android ${esc(appVersion() || '')}</p>`;
    }
    const sheet = openSheet({ title: 'Health Connect', body, foot: '<div class="btns"><button class="btn go" type="button" data-done>Done</button></div>' });
    $(sheet.el, '[data-done]').onclick = () => sheet.close();
  };

  async function refreshHealth() {
    refreshSamsung();
    const settings = await store.getSettings();
    healthCard.hidden = !settings.health?.enabled;
    if (healthCard.hidden) return;
    const p = await health.pending(state.date);
    const when = p.lastSentAt ? new Date(p.lastSentAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : null;
    const parts = [];
    if (p.delta.kcal > 0) parts.push(`${Math.round(p.delta.kcal).toLocaleString('en-GB')} kcal`);
    if (p.delta.water > 0) parts.push(`${Math.round(p.delta.water).toLocaleString('en-GB')} ml water`);
    $(healthCard, '[data-hstatus]').textContent = p.any
      ? `${parts.join(' · ') || 'New nutrients'} not sent yet${when ? ` · last sent ${when}` : ''}`
      : when ? `Up to date · last sent ${when}` : 'Nothing logged to send yet';
    $(healthCard, '[data-hsend]').disabled = !p.any;
    const warn = $(healthCard, '[data-hwarn]');
    warn.hidden = !p.reduced.length;
    warn.textContent = p.reduced.length
      ? 'Some amounts went down after you sent them (an entry was edited or deleted). Apple Health can only be added to from here, so adjust those in the Health app.'
      : '';
    $(healthCard, '[data-hundo]').hidden = !(await health.canUndo(state.date));
  }

  async function refresh() {
    refreshHealth();
    gut.refresh();
    bodyRow.refresh();
    planCard.refresh();
    $(hero, '[data-datebar]').replaceChildren(dateSwitcher(state.date, (d) => { state.date = d; refresh(); }, { future: true, tapToday: true }), el(`<a class="iconbtn gear" href="#/settings" aria-label="Settings" data-settings>${icons.settings}</a>`));
    const [settings, entries, waterList] = await Promise.all([store.settingsFor(state.date), store.entriesFor(state.date), store.waterFor(state.date)]); // that day's goals
    await fooddb.load();
    const t = totals(entries);

    // Calorie ring
    const eaten = t.kcal.value;
    const goal = settings.kcal;
    const remaining = goal - eaten;
    const st = goal && eaten > goal ? 'red' : 'green'; // green until the goal is passed
    const bar = $(hero, '.arc-bar');
    bar.setAttribute('class', `arc-bar c-${st}`);
    bar.style.strokeDashoffset = 100 * (1 - Math.min(1, goal ? eaten / goal : 0));
    bar.style.opacity = eaten > 0 ? 1 : 0; // a zero-length dash would still draw a round cap
    animateNumber($(hero, '[data-remaining]'), Math.abs(remaining));
    $(hero, '[data-remaining]').className = `cal-big num${remaining < 0 ? ' over' : ''}`;
    $(hero, '[data-remaining-label]').textContent = remaining < 0 ? 'Over' : 'Remaining';
    animateNumber($(hero, '[data-eaten]'), eaten);
    animateNumber($(hero, '[data-goal]'), goal);
    animateNumber($(hero, '[data-pct]'), goal ? (eaten / goal) * 100 : 0, (v) => `${Math.round(v)}%`);

    // Macros
    for (const m of MACROS) {
      const row = $(macroCard, `[data-macro="${m.key}"]`);
      const v = t[m.key].value;
      const g = settings[m.key];
      animateNumber($(row, '[data-v]'), v);
      $(row, '[data-g]').textContent = g;
      setFill($(row, '.fill'), g ? v / g : 0, limitStatus(v, g));
    }
    for (const s of SUBS) {
      const row = $(macroCard, `[data-sub="${s.key}"]`);
      const v = t[s.key].value;
      const g = settings[s.key] ?? s.limit;
      $(row, '[data-v]').textContent = fmt(v);
      $(row, '[data-g]').textContent = g;
      row.className = `macro-sub${g && v > g ? ' over' : ''}`; // a limit: fine until it's passed
      row.title = t[s.key].missing ? `${t[s.key].missing} logged ${t[s.key].missing === 1 ? 'food has' : 'foods have'} no ${s.label.toLowerCase()} data` : '';
    }

    // Water
    const ml = waterList.reduce((s, w) => s + w.ml, 0);
    const wgoal = settings.water || 2500;
    const frac = Math.min(1, ml / wgoal);
    $(water, '.level').style.transform = `translateY(${HYDRIA_H * (1 - frac) + (frac > 0 ? 0 : 6)}px)`;
    $(water, '.glass').classList.toggle('full', ml >= wgoal);
    $(water, '.glass').classList.toggle('over', ml > wgoal);
    // Overflow plays when you first pass the goal, and again each time you drink more.
    if (ml > wgoal && ml !== lastWaterMl) playSpill($(water, '.glass'));
    lastWaterMl = ml;
    animateNumber($(water, '[data-wv]'), ml / 1000, (v) => v.toFixed(2));
    $(water, '[data-wg]').textContent = (wgoal / 1000).toFixed(2).replace(/\.?0+$/, '');
    $(water, '[data-wleft]').textContent = ml > wgoal ? `Overflowing: ${Math.round(ml - wgoal).toLocaleString('en-GB')} ml past your goal.` : ml >= wgoal ? 'Goal reached — nice work.' : `${Math.round(wgoal - ml).toLocaleString('en-GB')} ml to go · ${waterList.length} ${waterList.length === 1 ? 'drink' : 'drinks'}`;
    $(water, '[data-undo]').disabled = !waterList.length;

    // Supplements
    const sum = await supps.refresh(entries);
    $(daily, '[data-supp-badge]').textContent = sum.total ? `${sum.done}/${sum.total}` : '';
    const med = await meds.refresh();
    $(daily, '[data-med-badge]').textContent = med.total ? `${med.done}/${med.total}` : '';

    // What supplements (or entries outside the four meals) add to the totals
    const outside = entries.filter((e) => !MEALS.some((m) => m.key === e.meal));
    const ot = totals(outside);
    const adds = ot.kcal.value >= 0.5 || ['protein', 'carbs', 'fat'].some((k) => ot[k].value >= 0.05);
    extraLine.hidden = !adds;
    if (adds) {
      $(extraLine, '[data-extra-l]').textContent = outside.every((e) => e.meal === 'supplements') ? 'Supplements' : 'Other entries';
      $(extraLine, '[data-extra-v]').innerHTML = `<b>${fmt(ot.kcal.value, 'kcal')} kcal</b> · P ${fmt(ot.protein.value)} · C ${fmt(ot.carbs.value)} · F ${fmt(ot.fat.value)}`;
    }

    // Meals
    for (const m of MEALS) {
      const card = $(mealsBox, `[data-meal="${m.key}"]`);
      const list = entries.filter((e) => e.meal === m.key).sort(store.byTime);
      const mt = totals(list);
      const [lo, hi] = MEAL_SHARE[m.key].map((f) => Math.round((settings.kcal * f) / 5) * 5);
      $(card, '[data-sub]').innerHTML = list.length
        ? `<b>${fmt(mt.kcal.value, 'kcal')} kcal</b> · P ${fmt(mt.protein.value)} · C ${fmt(mt.carbs.value)} · F ${fmt(mt.fat.value)}<span data-count hidden> · ${list.length} ${list.length === 1 ? 'item' : 'items'}</span>`
        : `Recommended ${lo.toLocaleString('en-GB')} – ${hi.toLocaleString('en-GB')} kcal`;
      const items = $(card, '[data-items]');
      items.innerHTML = '';
      for (const e of list) {
        const n = scale(e.per100, e.amount);
        const amountText = e.servingLabel && e.qty ? `${round1(e.qty)} × ${e.servingLabel}` : `${fmt(e.amount)} ${e.unit}`;
        const b = el(`
          <button class="item" type="button">
            <div class="item-main">
              <div class="item-name">${esc(e.name)}</div>
              <div class="item-meta num">${e.time ? `<span class="item-time">${esc(e.time)}</span> · ` : ''}${esc(amountText)}${e.recipe ? ` · ${esc(e.recipe)}` : ''} · P ${fmt(n.protein)} C ${fmt(n.carbs)} F ${fmt(n.fat)}</div>
            </div>
            <div class="item-kcal num">${n.kcal === null ? '—' : fmt(n.kcal, 'kcal')} <small>kcal</small></div>
          </button>`);
        b.onclick = async () => {
          const food = (e.foodId && (await store.getFood(e.foodId))) || { name: e.name, brand: e.brand, unit: e.unit, servings: [], source: 'entry' };
          openFoodDetail(food, { entry: e });
        };
        // Swipe left to remove straight from Today (with Undo).
        items.appendChild(swipeToDelete(b, {
          label: 'Remove',
          onDelete: async () => {
            await store.deleteEntry(e.id);
            changed();
            toast(`Removed ${e.name.slice(0, 28)}`, { label: 'Undo', run: async () => { await store.saveEntry(e); changed(); } });
          },
        }));
      }
      if (list.length) items.appendChild(el(`<a class="meal-more" href="#/meal?m=${m.key}">Meal details ${icons.next}</a>`));
      card.dataset.count = list.length;
      applyCollapse(card, m.key, list.length);
    }
  }
  return { refresh };
}
