// Nutrients, Foods and Settings screens.
import { el, esc, $, $$, icons, animateNumber, setFill, dateSwitcher, toast, addDays, parseKey, todayKey, confirmSheet, swipeToDelete } from './ui.js';
import { MICROS, MACROS, SUBS, totals, fmt, macroKcal, microStatus, limitPart, trackedGroups, trackedSince } from './nutrients.js';
import * as store from './store.js';
import * as fooddb from './fooddb.js';
import * as db from './db.js';
import { diaryCsv } from './diary.js';
import { HEALTH_FIELDS, CORE_KEYS, DEFAULT_SHORTCUT } from './health.js';
import { openSheet } from './ui.js';
import { openFoodDetail, openFoodForm, openRecipeEditor, openRecipeLog, recipeTotals, changed, removeFood, removeRecipe } from './sheets.js';

export function guessMeal() {
  const h = new Date().getHours();
  if (h < 11) return 'breakfast';
  if (h < 15) return 'lunch';
  if (h >= 17 && h < 21) return 'dinner';
  return 'snacks';
}

/** "This week · 20 – 26 Oct" with previous / next week buttons. */
function weekSwitcher(monday, onChange) {
  const sunday = addDays(monday, 6);
  const thisMonday = addDays(todayKey(), -((parseKey(todayKey()).getDay() + 6) % 7));
  const d = (k, month) => parseKey(k).toLocaleDateString('en-GB', month ? { day: 'numeric', month: 'short' } : { day: 'numeric' });
  const sameMonth = parseKey(monday).getMonth() === parseKey(sunday).getMonth();
  const name = monday === thisMonday ? 'This week' : monday === addDays(thisMonday, -7) ? 'Last week' : `Week of ${d(monday, true)}`;
  const w = el(`
    <div class="datesw" data-week="${monday}">
      <button type="button" data-prev aria-label="Previous week">${icons.back}</button>
      <div class="label"><span>${esc(name)}</span><small>${d(monday, !sameMonth)} – ${d(sunday, true)}</small></div>
      <button type="button" data-next aria-label="Next week" ${monday >= thisMonday ? 'disabled' : ''}>${icons.next}</button>
    </div>`);
  $(w, '[data-prev]').onclick = () => onChange(addDays(monday, -7));
  $(w, '[data-next]').onclick = () => onChange(addDays(monday, 7));
  return w;
}

// ======================================================================
// Nutrients
// ======================================================================
export function mountNutrients(view, state) {
  view.innerHTML = '';
  let mode = 'day'; // always opens on Day; Weekly average is one tap away
  const top = el('<div class="topbar with-date"><h1 class="title">Nutrients</h1></div>');
  const seg = el(`<div class="seg" role="tablist"><button role="tab" data-m="day">Day</button><button role="tab" data-m="week">Weekly average</button></div>`);
  const summary = el(`<div class="micro-sum">
      <div class="card"><div class="stat-v num c-red" data-low>0</div><div class="stat-l">Low / over</div></div>
      <div class="card"><div class="stat-v num c-amber" data-mid>0</div><div class="stat-l">Getting there</div></div>
      <div class="card"><div class="stat-v num c-green" data-ok>0</div><div class="stat-l">On target</div></div>
    </div>`);
  const card = el('<div></div>');
  const foot = el('<p class="note" data-foot style="padding:0 4px"></p>');
  view.append(top, seg, summary, card, foot);
  $$(seg, '[data-m]').forEach((b) => (b.onclick = () => { mode = b.dataset.m; refresh(); }));

  // Rows for the tracked nutrients only; rebuilt when the tracked set changes.
  let built = '';
  function build(groups) {
    const sig = groups.map((g) => g.items.map((m) => m.key).join()).join('|');
    if (sig === built) return;
    built = sig;
    card.innerHTML = groups.length ? groups.map((g) => `
    <div class="sub-h page">${g.label}</div>
    <section class="card" aria-label="${g.label}">${g.items.map((m) => `
    <div class="bar-row" data-k="${m.key}">
      <div class="bar-head"><span class="bar-name">${m.label} <span class="pill" data-pill></span></span><span class="bar-val num"><b data-v>0</b> / ${m.kind === 'limit' ? 'max ' : ''}<span data-t></span> ${m.unit}</span></div>
      <div class="track thin"><div class="fill"></div></div>
      <div class="days" data-days hidden>${'<i></i>'.repeat(7)}</div>
      <div class="nodata" data-ul hidden></div>
      <div class="nodata" data-nd hidden></div>
    </div>`).join('')}</section>`).join('')
      : '<section class="card"><p class="empty">No nutrients are tracked. Choose some in Settings → Tracked nutrients.</p></section>';
  }

  async function refresh() {
    // Weeks run Monday to Sunday; the switcher steps a week (or a day) at a time.
    const monday = addDays(state.date, -((parseKey(state.date).getDay() + 6) % 7));
    top.replaceChildren(el('<h1 class="title">Nutrients</h1>'), mode === 'week'
      ? weekSwitcher(monday, (d) => { state.date = addDays(d, 6) >= todayKey() ? todayKey() : d; refresh(); })
      : dateSwitcher(state.date, (d) => { state.date = d; refresh(); }));
    $$(seg, '[data-m]').forEach((b) => b.setAttribute('aria-selected', b.dataset.m === mode));
    // Goals as they were on the day shown (for a week: its last day so far); each strip cell uses its own day's.
    const goalsOn = await store.goalsByDate();
    const weekEnd = addDays(monday, 6) > todayKey() ? todayKey() : addDays(monday, 6);
    const settings = goalsOn(mode === 'day' ? state.date : weekEnd);
    const groups = trackedGroups(settings);
    const tracked = groups.flatMap((g) => g.items);
    build(groups);
    // A nutrient only counts from the day it was switched on: earlier days aren't marked low.
    const counts = (m, d) => { const since = trackedSince(settings, m.key); return !since || d >= since; };
    let values; // key -> { value, missing, limit }
    let perDay = null;
    let days = [];
    if (mode === 'day') {
      const list = await store.entriesFor(state.date);
      const t = totals(list);
      values = Object.fromEntries(tracked.map((m) => [m.key, { ...t[m.key], limit: limitPart(m, list), n: list.length ? 1 : 0 }]));
      foot.textContent = list.length ? '' : 'Nothing logged on this day yet.';
    } else {
      const from = monday;
      const all = await store.entriesBetween(from, addDays(from, 6));
      perDay = [];
      for (let i = 0; i < 7; i++) {
        const d = addDays(from, i);
        const list = all.filter((e) => e.date === d);
        days.push(d);
        perDay.push(list.length ? { t: totals(list), list } : null);
      }
      values = {};
      for (const m of tracked) {
        // Average over logged days since the nutrient was switched on.
        const use = perDay.filter((x, i) => x && counts(m, days[i]));
        const n = use.length;
        const avg = (f) => (n ? use.reduce((s, x) => s + f(x), 0) / n : 0);
        const lims = use.map((x) => limitPart(m, x.list));
        values[m.key] = {
          value: avg((x) => x.t[m.key].value),
          missing: use.reduce((s, x) => s + x.t[m.key].missing, 0),
          limit: lims.includes(null) ? null : n ? lims.reduce((a, b) => a + b, 0) / n : 0,
          n,
        };
      }
      const loggedDays = perDay.filter(Boolean).length;
      const nice = (k) => { const d = parseKey(k); return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}`; };
      const f = nice(from), t = nice(addDays(from, 6));
      foot.textContent = loggedDays
        ? `Average of ${loggedDays} logged ${loggedDays === 1 ? 'day' : 'days'}, ${f} – ${t}. Days with nothing logged, and days before a nutrient was switched on, are skipped. The strip under each bar shows Monday to Sunday.`
        : `Nothing logged in the week ${f} – ${t}.`;
    }
    let low = 0, mid = 0, ok = 0;
    for (const m of tracked) {
      const row = $(card, `[data-k="${m.key}"]`);
      const target = m.kind === 'limit' ? null : settings.micros[m.key] || m.target;
      const upper = settings.upper?.[m.key] ?? m.upper;
      const scaleTo = m.kind === 'limit' ? upper : target;
      const { value, missing, limit, n } = values[m.key];
      // Before it was switched on (day view), the value is shown but not judged.
      const notYet = mode === 'day' ? !counts(m, state.date) : !n && perDay.some((x, i) => x && !counts(m, days[i]));
      const judged = !notYet;
      const st = judged ? microStatus(m, value, target, upper, limit) : { status: 'none', pill: 'na', label: 'Not tracked yet' };
      if (judged && (mode === 'day' || n)) { if (st.status === 'red') low++; else if (st.status === 'amber') mid++; else ok++; }
      animateNumber($(row, '[data-v]'), value, (v) => fmt(v));
      $(row, '[data-t]').textContent = scaleTo ? Number(scaleTo).toLocaleString('en-GB') : '—';
      setFill($(row, '.fill'), scaleTo ? value / scaleTo : 0, st.status);
      const pill = $(row, '[data-pill]');
      pill.className = `pill ${st.pill}`;
      pill.textContent = st.label;
      const nd = $(row, '[data-nd]');
      nd.hidden = !missing;
      nd.textContent = missing ? `${missing} logged ${missing === 1 ? 'food has' : 'foods have'} no data for ${m.label} — the real total may be higher.` : '';
      // Upper-limit info, shown once the target is met (or always when exceeded).
      const ul = $(row, '[data-ul]');
      const ulText = upper ? `${Number(upper).toLocaleString('en-GB')} ${m.unit}` : '';
      const over = upper && limit !== null && limit > upper;
      if (m.kind !== 'limit' && upper && (value >= (target || 0) || over || (m.upperNote && value > upper))) {
        ul.hidden = false;
        const note = m.upperNote ? `<small class="ul-note">${esc(m.upperNote)}</small>` : '';
        const part = m.ulPart === 'supplements' ? ' from supplements' : m.ulPart === 'retinol' ? ' from preformed vitamin A' : '';
        ul.innerHTML = over && judged
          ? `<span class="c-red">Above the upper limit of ${ulText}${part}.</span>${note}`
          : `Upper limit ${ulText}.${note}`;
      } else ul.hidden = true;
      const strip = $(row, '[data-days]');
      strip.hidden = mode !== 'week';
      if (perDay) {
        $$(strip, 'i').forEach((cell, i) => {
          const x = perDay[i];
          const on = x && counts(m, days[i]);
          const g = goalsOn(days[i]);
          const dt = m.kind === 'limit' ? null : g.micros[m.key] || m.target;
          const du = g.upper?.[m.key] ?? m.upper;
          cell.className = on ? `bg-${microStatus(m, x.t[m.key].value, dt, du, limitPart(m, x.list)).status}` : '';
          cell.title = x ? `${fmt(x.t[m.key].value)} ${m.unit}${on ? '' : ' (before tracking)'}` : 'Nothing logged';
        });
      }
    }
    animateNumber($(summary, '[data-low]'), low);
    animateNumber($(summary, '[data-mid]'), mid);
    animateNumber($(summary, '[data-ok]'), ok);
  }
  return { refresh };
}

// ======================================================================
// Foods (my foods with starred ones first, saved meals)
// ======================================================================
export function mountFoods(view, state) {
  view.innerHTML = '';
  let tab = state.foodsTab === 'meals' ? 'meals' : 'mine';
  view.append(el('<div class="topbar"><h1 class="title">Foods</h1></div>'));
  view.append(el(`<a class="plan-entry" href="#/plan" data-plan-entry><span><b>Planner &amp; Pantry</b><small>Plan the week, track what\'s at home, build the shopping list</small></span>${icons.next}</a>`));
  const seg = el(`<div class="seg" role="tablist"><button role="tab" data-t="mine">My foods</button><button role="tab" data-t="meals">Saved meals</button></div>`);
  const actions = el(`<div class="btns" style="margin:0 0 12px"><button class="btn sm" type="button" data-nf>${icons.plus} New food</button><button class="btn sm" type="button" data-nm>${icons.plus} New meal</button></div>`);
  const card = el('<section class="card"></section>');
  const hint = el('<p class="hint">Swipe left on an item to delete it.</p>');
  view.append(seg, actions, card, hint);
  $(actions, '[data-nf]').onclick = () => openFoodForm(null);
  $(actions, '[data-nm]').onclick = () => openRecipeEditor(null);
  $$(seg, '[data-t]').forEach((b) => (b.onclick = () => { tab = state.foodsTab = b.dataset.t; refresh(); }));

  // Queued so overlapping refreshes can't both append rows.
  let chain = Promise.resolve();
  function refresh() {
    chain = chain.then(refreshNow).catch((e) => console.error(e));
    return chain;
  }

  async function refreshNow() {
    await fooddb.load();
    $$(seg, '[data-t]').forEach((b) => b.setAttribute('aria-selected', b.dataset.t === tab));
    card.innerHTML = '';
    hint.hidden = false;
    if (tab === 'meals') {
      const recipes = (await store.getRecipes()).sort((a, b) => a.name.localeCompare(b.name));
      if (!recipes.length) card.innerHTML = '<p class="empty">No saved meals yet. Tap “New meal” to combine foods you often eat together.</p>';
      hint.hidden = !recipes.length;
      for (const r of recipes) {
        const t = await recipeTotals(r);
        const row = el(`<button class="result" type="button"><div class="item-main"><div class="item-name">${esc(r.name)}</div>
          <div class="macros-line"><b>${fmt(t.kcal, 'kcal')}</b> kcal · P ${fmt(t.protein)} · C ${fmt(t.carbs)} · F ${fmt(t.fat)} · ${r.items.length} items</div></div></button>`);
        row.onclick = () => openRecipeLog(r, { date: todayKey(), meal: guessMeal(), onLogged: () => changed(), onEdited: refresh });
        card.appendChild(swipeToDelete(row, { onDelete: () => removeRecipe(r) }));
      }
      return;
    }
    const foods = (await store.getFoods()).filter(store.isMine).sort(store.byMine);
    if (!foods.length) card.innerHTML = '<p class="empty">No foods yet. Foods you create, scan or save appear here; tap the star on a food to pin it to the top.</p>';
    hint.hidden = !foods.length;
    for (const f of foods) {
      const { per100, estimated } = store.resolve(f);
      const noData = [...store.trackedKeys()].filter((k) => per100[k] === null).length;
      const row = el(`<button class="result" type="button"><div class="item-main">
        <div class="item-name">${f.favourite ? '<span class="star-mark" aria-label="Starred">★</span> ' : ''}${esc(f.name)}</div>
        <div class="macros-line"><b>${fmt(per100.kcal, 'kcal')}</b> kcal · P ${fmt(per100.protein)} · C ${fmt(per100.carbs)} · F ${fmt(per100.fat)} <span class="muted">per 100${f.unit || 'g'}</span>
        ${noData ? ` · <span class="pill na">${noData} no data</span>` : estimated.length ? ' · <span class="pill est">micros est.</span>' : ''}</div></div></button>`);
      row.onclick = () => openFoodDetail(f, { date: todayKey(), meal: guessMeal(), onLogged: () => { changed(); toast(`Logged ${f.name.slice(0, 28)} to today`); } });
      card.appendChild(swipeToDelete(row, { onDelete: () => removeFood(f) }));
    }
  }
  return { refresh };
}

/**
 * Macros that add up to the calorie goal. Protein is kept (it's usually the
 * one you care about); carbs and fat are rescaled keeping their calorie split.
 * If protein alone is over the goal, all three are scaled down.
 */
export function balanceMacros({ kcal, protein, carbs, fat }) {
  const p = Number(protein) || 0, c = Number(carbs) || 0, f = Number(fat) || 0;
  const rest = kcal - p * 4;
  if (rest <= 0) {
    const k = kcal / Math.max(1, macroKcal(p, c, f));
    return { protein: Math.round(p * k), carbs: Math.round(c * k), fat: Math.round(f * k) };
  }
  const cK = c * 4, fK = f * 9;
  const share = cK + fK > 0 ? cK / (cK + fK) : 0.55;
  return { protein: p, carbs: Math.round((rest * share) / 4), fat: Math.round((rest * (1 - share)) / 9) };
}

// ======================================================================
// Settings
// ======================================================================
export function mountSettings(view) {
  view.innerHTML = '';
  const head = el(`<div class="meal-top"><a class="iconbtn" href="#/today" data-back aria-label="Back">${icons.back}</a><h1 class="title">Settings</h1></div>`);
  // Settings opens from a gear button: step back to wherever that was.
  $(head, '[data-back]').onclick = (e) => { if (window.__prevRoute && window.__prevRoute !== 'tracked') { e.preventDefault(); history.back(); } };
  view.append(head);
  const goals = el(`
    <section class="card">
      <div class="eyebrow">Daily goals</div>
      <p class="note" style="margin-bottom:4px">Changes apply from today onwards. Earlier days keep the goals they had, so a day you were on target stays on target.</p>
      <label class="field"><span>Calories <i class="unit">(kcal)</i></span><input class="input num" type="number" inputmode="numeric" min="0" step="1" data-s="kcal"></label>
      <div class="grid3">
        ${MACROS.map((m) => `<label class="field"><span>${m.label} <i class="unit">(g)</i></span><input class="input num" type="number" inputmode="numeric" min="0" step="1" data-s="${m.key}"></label>`).join('')}
      </div>
      <div class="grid2">
        ${SUBS.map((s) => `<label class="field"><span>${s.label} max <i class="unit">(g)</i></span><input class="input num" type="number" inputmode="numeric" min="0" step="1" data-s="${s.key}"></label>`).join('')}
      </div>
      <div class="kv" style="border-top:0;padding-top:4px"><span class="muted">Macros add up to</span><b class="num" data-mk></b></div>
      <p class="note" data-mdiff style="margin-top:0"></p>
      <div class="btns" data-fix hidden style="flex-wrap:wrap">
        <button class="btn sm go" type="button" data-balance>Balance macros</button>
        <button class="btn sm" type="button" data-usemk>Set calorie goal to match macros</button>
      </div>
      <label class="field" style="margin-top:16px"><span>Water (litres)</span><input class="input num" type="number" inputmode="decimal" min="0" step="0.1" data-s="water"></label>
    </section>`);
  const micros = el(`
    <section class="card">
      <div class="eyebrow">Micronutrients</div>
      <a class="trk-link" href="#/tracked">
        <span><b>Tracked nutrients</b><br><small class="muted" data-trk></small></span>
        <span class="trk-chev" aria-hidden="true">${icons.back}</span>
      </a>
      <p class="note" style="margin-bottom:0">Choose which vitamins, minerals, fibre and fats to track, and set their daily targets and upper limits.</p>
    </section>`);
  // Appearance: there is one look now (the dark, cinematic one), so the switch is hidden.
  const look = el(`
    <section class="card" hidden>
      <div class="eyebrow">Appearance</div>
      <div class="seg" role="tablist" style="margin:12px 0 2px"><button role="tab" data-theme="system">Automatic</button><button role="tab" data-theme="light">Light</button><button role="tab" data-theme="dark">Dark</button></div>
    </section>`);
  const healthBox = el(`
    <section class="card">
      <div class="eyebrow">Apple Health</div>
      <p class="note">Send your daily nutrition and water to Apple Health. iPhone web apps can't write to Health directly, so this uses a Shortcut that you build once in Apple's Shortcuts app.</p>
      <button class="btn sm block" type="button" data-hguide>How to set it up</button>
      <div class="toggle" style="margin-top:10px"><span>Show “Send to Health” on Today</span><label class="switch"><input type="checkbox" data-henabled aria-label="Enable Apple Health sync"><span></span></label></div>
      <label class="field"><span>Shortcut name</span><input class="input" data-hname autocomplete="off" autocapitalize="off"></label>
    </section>`);
  const data = el(`
    <section class="card">
      <div class="eyebrow">Your data</div>
      <p class="note">Everything is stored on this device only. Export a backup regularly — especially before clearing Safari data or changing phones.</p>
      <div class="btns"><button class="btn" type="button" data-export>Export JSON</button><button class="btn" type="button" data-import>Import JSON</button></div>
      <button class="btn block" type="button" data-diary style="margin-top:10px">Export food diary (CSV)</button>
      <p class="note">The food diary is a spreadsheet of every food you've logged, day by day and meal by meal, with calories, macros, tracked nutrients and a total for each day. It opens in Numbers, Excel or Google Sheets. It's for reading, not for restoring: use the JSON backup for that.</p>
      <input type="file" accept="application/json,.json" data-file hidden>
      <p class="note" data-counts></p>
    </section>`);
  const about = el(`
    <section class="card">
      <div class="eyebrow">Food database</div>
      <p class="note" data-dbinfo></p>
      <p class="note">Branded products from Open Food Facts (openfoodfacts.org, ODbL). Generic foods from the UK Composition of Foods Integrated Dataset (CoFID), Public Health England / OHID.</p>
      <p class="note" data-ver></p>
    </section>`);
  view.append(goals, micros, look, healthBox, data, about);

  let s;
  const save = async () => { await store.saveSettings(s); changed(); };

  async function refresh() {
    s = structuredClone(await store.getSettings());
    for (const inp of $$(goals, '[data-s]')) {
      const k = inp.dataset.s;
      if (document.activeElement !== inp) inp.value = k === 'water' ? s.water / 1000 : s[k];
    }
    $(micros, '[data-trk]').textContent = `${(s.tracked || []).length} of ${MICROS.length} tracked`;
    $$(look, '[data-theme]').forEach((b) => b.setAttribute('aria-selected', b.dataset.theme === (s.theme || 'system')));
    $(healthBox, '[data-henabled]').checked = !!s.health?.enabled;
    if (document.activeElement !== $(healthBox, '[data-hname]')) $(healthBox, '[data-hname]').value = s.health?.shortcut || DEFAULT_SHORTCUT;
    updateMacroKcal();
    const [foods, recipes, entries] = await Promise.all([store.getFoods(), store.getRecipes(), db.getAll('entries')]);
    const days = new Set(entries.map((e) => e.date)).size;
    $(data, '[data-counts]').textContent = `${entries.length} logged entries over ${days} ${days === 1 ? 'day' : 'days'} · ${foods.length} saved foods · ${recipes.length} saved meals`;
    await fooddb.load();
    const info = fooddb.info();
    $(about, '[data-dbinfo]').innerHTML = info.full
      ? `<b style="color:var(--text)">${info.count.toLocaleString('en-GB')}</b> generic foods from ${esc(info.source)}, available offline.`
      : `Using the bundled starter set (${info.count} common foods, approximate values). The full CoFID dataset is added automatically when the site is deployed with the included GitHub Action.`;
    $(about, '[data-ver]').textContent = `App version ${window.APP_VERSION || ''}`;
  }

  function updateMacroKcal() {
    const mk = macroKcal(s.protein, s.carbs, s.fat);
    $(goals, '[data-mk]').textContent = `${Math.round(mk).toLocaleString('en-GB')} kcal`;
    const diff = Math.round(mk - s.kcal);
    const off = Math.abs(diff) >= 10;
    const dEl = $(goals, '[data-mdiff]');
    if (!off) { dEl.innerHTML = '<span class="c-green">Balanced: macros match your calorie goal.</span>'; }
    else dEl.innerHTML = `<span class="c-red">${Math.abs(diff).toLocaleString('en-GB')} kcal ${diff > 0 ? 'over' : 'under'} your calorie goal.</span> Protein & carbs 4 kcal/g, fat 9 kcal/g.`;
    // Macros turn red until they add up to the calorie goal.
    for (const m of MACROS) $(goals, `[data-s="${m.key}"]`).classList.toggle('bad', off);
    $(goals, '[data-mk]').classList.toggle('c-red', off);
    $(goals, '[data-fix]').hidden = !off;
    $(goals, '[data-balance]').textContent = `Balance macros to ${Math.round(s.kcal).toLocaleString('en-GB')} kcal`;
    $(goals, '[data-usemk]').textContent = `Or set calories to ${Math.round(mk).toLocaleString('en-GB')} kcal`;
  }

  for (const inp of $$(goals, '[data-s]')) {
    inp.oninput = () => {
      const k = inp.dataset.s;
      const v = Number(inp.value);
      if (inp.value === '' || !(v >= 0)) return;
      s[k] = k === 'water' ? Math.round(v * 1000) : Math.round(v);
      updateMacroKcal();
    };
    inp.onchange = save;
  }
  // Fit carbs and fat to the calorie goal, keeping protein and the carb:fat split.
  $(goals, '[data-balance]').onclick = async () => {
    const b = balanceMacros(s);
    Object.assign(s, b);
    for (const k of ['protein', 'carbs', 'fat']) $(goals, `[data-s="${k}"]`).value = s[k];
    updateMacroKcal();
    await save();
    toast(`Macros balanced to ${s.kcal.toLocaleString('en-GB')} kcal`);
  };
  $(goals, '[data-usemk]').onclick = async () => {
    s.kcal = Math.round(macroKcal(s.protein, s.carbs, s.fat));
    $(goals, '[data-s="kcal"]').value = s.kcal;
    updateMacroKcal();
    await save();
    toast('Calorie goal updated');
  };
  $$(look, '[data-theme]').forEach((b) => (b.onclick = async () => {
    s.theme = b.dataset.theme;
    window.dispatchEvent(new CustomEvent('theme-change', { detail: s.theme }));
    await save();
  }));
  $(healthBox, '[data-henabled]').onchange = async (e) => {
    s.health = { ...(s.health || {}), enabled: e.target.checked };
    await save();
    if (e.target.checked) toast('Tap “Send to Health” on the Today screen');
  };
  $(healthBox, '[data-hname]').onchange = async (e) => {
    s.health = { ...(s.health || {}), shortcut: e.target.value.trim() || DEFAULT_SHORTCUT };
    await save();
  };
  $(healthBox, '[data-hguide]').onclick = () => openHealthGuide(s.health?.shortcut || DEFAULT_SHORTCUT);

  // iOS home-screen apps can't always trigger downloads; the share sheet lets you "Save to Files".
  async function saveFile(text, name, type) {
    const blob = new Blob([text], { type });
    const f = new File([blob], name, { type });
    if (navigator.canShare?.({ files: [f] }) && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
      try { await navigator.share({ files: [f], title: name }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return true;
  }
  $(data, '[data-export]').onclick = async () => {
    const json = await db.exportAll();
    if (await saveFile(JSON.stringify(json, null, 1), `pithos-backup-${todayKey()}.json`, 'application/json')) toast('Backup exported');
  };
  $(data, '[data-diary]').onclick = async () => {
    const [entries, water] = await Promise.all([db.getAll('entries'), db.getAll('water')]);
    if (!entries.length) return toast('Nothing logged yet');
    // A byte-order mark so Excel reads µg and × correctly.
    const csv = '\ufeff' + diaryCsv(entries, water, await store.getSettings());
    if (await saveFile(csv, `pithos-food-diary-${todayKey()}.csv`, 'text/csv')) toast('Food diary exported');
  };
  const file = $(data, '[data-file]');
  $(data, '[data-import]').onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    let json;
    try { json = JSON.parse(await f.text()); } catch { return toast('That file is not valid JSON'); }
    if (json?.app !== 'macrotracker') return toast('Not a backup from this app');
    const n = json.data?.entries?.length ?? 0;
    if (!(await confirmSheet(`Replace ALL current data with this backup (${n} entries, exported ${json.exportedAt ? new Date(json.exportedAt).toLocaleString('en-GB') : 'unknown date'})?`, 'Replace data'))) return;
    try {
      await db.importAll(json);
      store.resetCache();
      changed();
      toast('Backup restored');
    } catch (e) {
      toast(`Import failed: ${e.message}`);
    }
  };
  return { refresh };
}

// ======================================================================
// Apple Health setup guide
// ======================================================================
function openHealthGuide(name) {
  const row = ([key, type, unit]) => `<tr><td><code>${key}</code></td><td>${esc(type)}</td><td>${esc(unit)}</td></tr>`;
  const body = el(`
    <div class="guide">
      <p class="note" style="margin-top:0">You only do this once. It takes about 10 minutes. After that, tap <b>Send to Health</b> on the Today screen whenever you want to sync. Pithos sends only what's new since your last send, so nothing is counted twice.</p>
      <ol>
        <li>Open Apple's <b>Shortcuts</b> app and tap <b>+</b> to make a new shortcut.</li>
        <li>Tap the name at the top, choose <b>Rename</b> and call it exactly <b>${esc(name)}</b>.</li>
        <li>Tap <b>Search Actions</b>, find <b>Get Dictionary from Input</b> and add it. It should read “Get dictionary from <i>Shortcut Input</i>”. If Shortcuts asks what input it receives, choose <b>Text</b>.</li>
        <li>Add <b>Get Dictionary Value</b>. Set it to “Get <b>Value</b> for <b>date</b> in <i>Dictionary</i>”. Then tap the action's result and <b>Rename</b> it to <b>Date</b>.</li>
        <li>Now, for each nutrient you want in Health (start with the first five):
          <ol type="a">
            <li>Add <b>Get Dictionary Value</b> → “Get <b>Value</b> for <b>kcal</b> in <i>Dictionary</i>”. Use the key from the table below, and make sure it points at the <i>Dictionary</i> from step 3.</li>
            <li>Add <b>Log Health Sample</b>. Set <b>Type</b> to the Health type in the table (e.g. <b>Dietary Energy</b>), <b>Value</b> to the <i>Dictionary Value</i> you just got, the unit from the table, and <b>Date</b> to <i>Date</i>.</li>
          </ol>
        </li>
        <li>Tap <b>Done</b>. Back in Pithos, turn on <b>Show “Send to Health” on Today</b> and tap <b>Send to Health</b>. The first time, iOS asks for permission to write to Health: tap <b>Allow</b>. Then swipe back to Pithos.</li>
      </ol>
      <div class="list-h">Keys, Health types and units</div>
      <table class="htable">
        <thead><tr><th>Key</th><th>Health type</th><th>Unit</th></tr></thead>
        <tbody>${HEALTH_FIELDS.filter(([k]) => CORE_KEYS.includes(k)).map(row).join('')}
          <tr><td colspan="3" class="muted small" style="padding-top:10px">Optional extras:</td></tr>
          ${HEALTH_FIELDS.filter(([k]) => !CORE_KEYS.includes(k)).map(row).join('')}</tbody>
      </table>
      <div class="list-h">Good to know</div>
      <ul>
        <li>Every key is always sent, even when it's 0, so you can add as many or as few nutrients as you like.</li>
        <li>If you edit or delete food after sending, Health can't be reduced from Pithos. Fix it in the Health app (Browse → Nutrition → the nutrient → Show All Data).</li>
        <li>Omega-3s aren't sent: Apple Health has no type for them.</li>
        <li>If a send doesn't arrive, tap <b>Didn't arrive? Mark as not sent</b> on the Today screen and send again.</li>
      </ul>
    </div>`);
  openSheet({ title: 'Apple Health setup', body, tall: true });
}
