// Medications: the schedule maths (pure, no storage or DOM, so it can be unit-tested).
//
// A medication:
//   { id, name, dose: '1 tablet', times: ['morning', 'night'],
//     freq: { type: 'daily' } | { type: 'every', n: 2 } | { type: 'weekly', days: [1, 4] },
//     start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' | null (ongoing), notes: '' }
// One dose is due at each of its times, on each day the schedule says, from start to end
// (both included). Taken doses are kept per day: { 'YYYY-MM-DD': { medId: ['morning'] } }.

export const TIMES = [
  { key: 'morning', label: 'Morning' },
  { key: 'midday', label: 'Midday' },
  { key: 'evening', label: 'Evening' },
  { key: 'night', label: 'Night' },
];
export const TIME_LABEL = Object.fromEntries(TIMES.map((t) => [t.key, t.label]));
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const toDate = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fromDate = (dt) => dt.toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
export const addDays = (ymd, n) => { const dt = toDate(ymd); dt.setUTCDate(dt.getUTCDate() + n); return fromDate(dt); };

/** Times sorted in day order. */
export const sortTimes = (times) => TIMES.map((t) => t.key).filter((k) => times.includes(k));

/** Is the medication scheduled at all on this date? */
export function isDueOn(med, date) {
  if (!med || !med.times?.length) return false;
  if (med.start && date < med.start) return false;
  if (med.end && date > med.end) return false;
  const f = med.freq || { type: 'daily' };
  if (f.type === 'every') {
    const n = Math.max(1, Math.round(f.n || 1));
    return daysBetween(med.start || date, date) % n === 0;
  }
  if (f.type === 'weekly') return (f.days || []).includes(toDate(date).getUTCDay());
  return true;
}

/** The doses due on a date: [{ med, time }], in time-of-day order. */
export function dosesOn(meds, date) {
  const out = [];
  for (const t of TIMES) for (const m of meds) if (isDueOn(m, date) && m.times.includes(t.key)) out.push({ med: m, time: t.key });
  return out;
}

/** "1 tablet · morning, every day" / "night, every 2 days" / "morning, Mon and Thu" */
export function scheduleText(med) {
  const times = sortTimes(med.times || []).map((k) => TIME_LABEL[k].toLowerCase());
  const when = times.length > 1 ? `${times.slice(0, -1).join(', ')} and ${times.at(-1)}` : times[0] || '';
  const f = med.freq || { type: 'daily' };
  let how = 'every day';
  if (f.type === 'every') how = Number(f.n) === 1 ? 'every day' : `every ${f.n} days`;
  if (f.type === 'weekly') {
    const d = [...(f.days || [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((i) => WEEKDAYS[i]);
    how = d.length === 7 ? 'every day' : d.length ? (d.length > 1 ? `${d.slice(0, -1).join(', ')} and ${d.at(-1)}` : d[0]) : 'no days chosen';
  }
  const perDay = (med.times || []).length;
  const count = perDay > 1 ? `${perDay}× a day: ` : '';
  return [med.dose, `${count}${when}, ${how}`].filter(Boolean).join(' · ');
}

/** Days left including today (null = ongoing; 0 = finished). */
export function daysLeft(med, today) {
  if (!med.end) return null;
  return Math.max(0, daysBetween(today, med.end) + 1);
}

/** End date for "for N days/weeks" starting on start (the last day it is taken). */
export function endFor(start, n, unit = 'days') {
  const days = Math.round(Number(n) || 0) * (unit === 'weeks' ? 7 : 1);
  return days > 0 ? addDays(start, days - 1) : null;
}

/** Toggle one dose in the taken log (returns a new log). */
export function toggleTaken(log, date, medId, time) {
  const day = { ...(log[date] || {}) };
  const set = new Set(day[medId] || []);
  if (set.has(time)) set.delete(time); else set.add(time);
  if (set.size) day[medId] = [...set]; else delete day[medId];
  const out = { ...log, [date]: day };
  if (!Object.keys(day).length) delete out[date];
  return out;
}
export const isTaken = (log, date, medId, time) => !!log[date]?.[medId]?.includes(time);
