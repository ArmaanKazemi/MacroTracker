// Medications on the Today screen: the doses due that day, ticked off as you take them,
// plus an editor for each medication (dose, times of day, how often, start and how long).
import { el, esc, $, $$, icons, openSheet, toast, todayKey } from './ui.js';
import * as store from './store.js';
import * as db from './db.js';
import { changed } from './sheets.js';
import { TIMES, TIME_LABEL, WEEKDAYS, dosesOn, scheduleText, daysLeft, endFor, daysBetween, toggleTaken, isTaken, sortTimes } from './medications.js';

const niceDate = (ymd) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};

export function medsCard(getDate) {
  const card = el(`
    <div class="daily-page meds" aria-label="Medications">
      <div class="supp-top"><span class="muted small" data-count></span><button class="btn sm link" type="button" data-med-edit hidden>Edit</button></div>
      <div class="supp-grid" data-list></div>
      <div class="med-notes" data-notes></div>
    </div>`);
  const list = $(card, '[data-list]');
  let editing = false;
  const editBtn = $(card, '[data-med-edit]');
  editBtn.onclick = () => { editing = !editing; card.classList.toggle('editing', editing); editBtn.textContent = editing ? 'Done' : 'Edit'; refresh(); };

  async function refresh() {
    const date = getDate();
    const [meds, log] = await Promise.all([store.getMedications(), store.getMedLog()]);
    const doses = dosesOn(meds, date);
    const done = doses.filter((d) => isTaken(log, date, d.med.id, d.time)).length;
    $(card, '[data-count]').textContent = !meds.length
      ? 'Add your medications, then tick each dose off as you take it.'
      : doses.length ? `${done} of ${doses.length} ${doses.length === 1 ? 'dose' : 'doses'} taken` : 'Nothing due on this day.';
    editBtn.hidden = !meds.length;
    if (!meds.length && editing) { editing = false; card.classList.remove('editing'); editBtn.textContent = 'Edit'; }
    list.innerHTML = '';
    if (editing) {
      // Every medication, due today or not, to open its editor
      for (const m of meds) {
        const pill = el(`<button class="supp-pill" type="button" data-med="${esc(m.id)}">
          <span class="supp-text"><span class="supp-name">${esc(m.name)}</span><span class="supp-dose">${esc(scheduleText(m))}</span></span>
          <span class="supp-pen" aria-hidden="true">${icons.edit}</span></button>`);
        pill.onclick = () => openMedEditor(m);
        list.appendChild(pill);
      }
    } else {
      for (const { med, time } of doses) {
        const taken = isTaken(log, date, med.id, time);
        const pill = el(`
          <button class="supp-pill${taken ? ' taken' : ''}" type="button" role="checkbox" aria-checked="${taken}" data-dose="${esc(med.id)}|${time}">
            <span class="supp-check" aria-hidden="true">${taken ? icons.check : ''}</span>
            <span class="supp-text"><span class="supp-name">${esc(med.name)}</span><span class="supp-dose">${esc([med.dose, TIME_LABEL[time]].filter(Boolean).join(' · '))}</span></span>
          </button>`);
        pill.onclick = async () => {
          await store.saveMedLog(toggleTaken(await store.getMedLog(), date, med.id, time));
          if (!taken) navigator.vibrate?.(12);
          changed();
        };
        list.appendChild(pill);
      }
    }
    const add = el(`<button class="supp-pill supp-add" type="button" data-add-med>${icons.plus}<span class="supp-text"><span class="supp-name">Add</span></span></button>`);
    add.onclick = () => openMedEditor(null);
    list.appendChild(add);
    // Courses that end, and notes for what's due
    const today = todayKey();
    const lines = [];
    for (const m of meds) {
      const left = daysLeft(m, today);
      if (left !== null && left > 0 && left <= 60) lines.push(`${esc(m.name)}: ${left} ${left === 1 ? 'day' : 'days'} left (last dose ${esc(niceDate(m.end))})`);
      else if (left === 0) lines.push(`${esc(m.name)}: course finished ${esc(niceDate(m.end))}`);
    }
    for (const m of new Set(doses.map((d) => d.med))) if (m.notes) lines.push(`${esc(m.name)}: ${esc(m.notes)}`);
    $(card, '[data-notes]').innerHTML = lines.map((l) => `<p class="note">${l}</p>`).join('');
    return { done, total: doses.length };
  }
  return { el: card, refresh };
}

export function openMedEditor(med) {
  const today = todayKey();
  const m = med ? structuredClone(med) : { id: 'm-' + db.uid(), name: '', dose: '1 tablet', times: ['morning'], freq: { type: 'daily' }, start: today, end: null, notes: '' };
  const f = m.freq || { type: 'daily' };
  const lenDays = m.end ? daysBetween(m.start || today, m.end) + 1 : 7;
  const body = el(`
    <form class="med-form">
      <label class="field"><span>Name</span><input class="input" data-name required value="${esc(m.name)}" placeholder="e.g. Doxycycline" autocomplete="off"></label>
      <label class="field"><span>Dose</span><input class="input" data-dose value="${esc(m.dose || '')}" placeholder="e.g. 1 tablet, 2 capsules, 5 ml" autocomplete="off"></label>
      <div class="field"><span class="field-l">When in the day <i class="unit">(one dose each)</i></span>
        <div class="chips med-chips" data-times>${TIMES.map((t) => `<button type="button" class="chip" data-time="${t.key}" aria-pressed="${m.times.includes(t.key)}">${t.label}</button>`).join('')}</div></div>
      <div class="field"><span class="field-l">How often</span>
        <div class="seg" role="radiogroup" data-freq>
          <button type="button" role="radio" data-f="daily" aria-checked="${f.type === 'daily'}">Every day</button>
          <button type="button" role="radio" data-f="every" aria-checked="${f.type === 'every'}">Every few days</button>
          <button type="button" role="radio" data-f="weekly" aria-checked="${f.type === 'weekly'}">Weekly</button>
        </div>
        <label class="med-sub" data-every-row><span>Every</span><input class="input num" type="number" inputmode="numeric" min="2" max="60" step="1" data-every value="${f.type === 'every' ? f.n : 2}"><span>days</span></label>
        <div class="chips med-chips" data-days-row>${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button type="button" class="chip" data-day="${d}" aria-pressed="${(f.days || []).includes(d)}">${WEEKDAYS[d]}</button>`).join('')}</div>
      </div>
      <label class="field"><span>Starts</span><input class="input" type="date" data-start value="${esc(m.start || today)}"></label>
      <div class="field"><span class="field-l">How long</span>
        <div class="seg" role="radiogroup" data-len>
          <button type="button" role="radio" data-l="ongoing" aria-checked="${!m.end}">Ongoing</button>
          <button type="button" role="radio" data-l="course" aria-checked="${!!m.end}">For a set time</button>
        </div>
        <label class="med-sub" data-len-row><span>For</span><input class="input num" type="number" inputmode="numeric" min="1" step="1" data-len-n value="${lenDays % 7 === 0 && lenDays >= 14 ? lenDays / 7 : lenDays}">
          <select class="input" data-len-unit><option value="days"${lenDays % 7 === 0 && lenDays >= 14 ? '' : ' selected'}>days</option><option value="weeks"${lenDays % 7 === 0 && lenDays >= 14 ? ' selected' : ''}>weeks</option></select></label>
        <p class="note" data-len-note></p>
      </div>
      <label class="field"><span>Notes <i class="unit">(optional)</i></span><input class="input" data-notes value="${esc(m.notes || '')}" placeholder="e.g. with a full glass of water, not with dairy" autocomplete="off"></label>
    </form>`);
  const foot = el(`<div class="btns">${med ? '<button class="btn danger" type="button" data-del>Delete</button>' : ''}<button class="btn go" type="button" data-save>${med ? 'Save' : 'Add medication'}</button></div>`);
  const sheet = openSheet({ title: med ? 'Edit medication' : 'New medication', body, foot, tall: true });

  const press = (b) => b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
  $$(body, '[data-time], [data-day]').forEach((b) => (b.onclick = () => press(b)));
  const pick = (group, attr) => $$(body, `${group} [${attr}]`).forEach((b) => (b.onclick = () => { $$(body, `${group} [${attr}]`).forEach((x) => x.setAttribute('aria-checked', String(x === b))); sync(); }));
  pick('[data-freq]', 'data-f');
  pick('[data-len]', 'data-l');
  const freqType = () => $(body, '[data-freq] [aria-checked="true"]').dataset.f;
  const isCourse = () => $(body, '[data-len] [aria-checked="true"]').dataset.l === 'course';
  const courseEnd = () => endFor($(body, '[data-start]').value || today, $(body, '[data-len-n]').value, $(body, '[data-len-unit]').value);
  function sync() {
    $(body, '[data-every-row]').hidden = freqType() !== 'every';
    $(body, '[data-days-row]').hidden = freqType() !== 'weekly';
    $(body, '[data-len-row]').hidden = !isCourse();
    const end = isCourse() ? courseEnd() : null;
    $(body, '[data-len-note]').textContent = isCourse() ? (end ? `Last dose ${niceDate(end)}.` : 'Enter how long.') : 'Keeps going until you change it.';
  }
  ['[data-start]', '[data-len-n]', '[data-len-unit]'].forEach((s) => ($(body, s).oninput = sync));
  $(body, '[data-len-unit]').onchange = sync;
  sync();

  $(foot, '[data-save]').onclick = async () => {
    const name = $(body, '[data-name]').value.trim();
    if (!name) { $(body, '[data-name]').focus(); return toast('Give it a name'); }
    const times = sortTimes($$(body, '[data-time][aria-pressed="true"]').map((b) => b.dataset.time));
    if (!times.length) return toast('Choose when in the day');
    const type = freqType();
    const freq = type === 'every' ? { type, n: Math.max(2, Math.round(Number($(body, '[data-every]').value) || 2)) }
      : type === 'weekly' ? { type, days: $$(body, '[data-day][aria-pressed="true"]').map((b) => Number(b.dataset.day)) } : { type: 'daily' };
    if (type === 'weekly' && !freq.days.length) return toast('Choose the days of the week');
    const start = $(body, '[data-start]').value || today;
    const end = isCourse() ? courseEnd() : null;
    if (isCourse() && !end) { $(body, '[data-len-n]').focus(); return toast('Enter how long'); }
    Object.assign(m, { name, dose: $(body, '[data-dose]').value.trim(), times, freq, start, end, notes: $(body, '[data-notes]').value.trim() });
    const list = await store.getMedications();
    const i = list.findIndex((x) => x.id === m.id);
    if (i >= 0) list[i] = m; else list.push(m);
    await store.saveMedications(list);
    changed();
    sheet.close();
    toast(med ? 'Medication updated' : `Added ${name}`);
  };
  const del = $(foot, '[data-del]');
  if (del) del.onclick = async () => {
    const list = await store.getMedications();
    const i = list.findIndex((x) => x.id === m.id);
    if (i < 0) return sheet.close();
    const [removed] = list.splice(i, 1);
    await store.saveMedications(list);
    changed();
    sheet.close();
    toast(`Deleted ${removed.name}`, { label: 'Undo', run: async () => { const l = await store.getMedications(); l.splice(i, 0, removed); await store.saveMedications(l); changed(); } });
  };
}
