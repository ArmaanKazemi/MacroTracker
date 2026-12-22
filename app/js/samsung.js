// Samsung Health, through Health Connect, in Pithos for Android.
// The Android app adds window.PithosAndroid; on the web (and on iPhone) none of this shows.
// Each meal becomes one Health Connect nutrition record, keyed by date and meal, so sending
// the same day again updates it instead of adding it twice.
import { MEALS, totals } from './nutrients.js';

/** Nutrients Health Connect can store, with the units Pithos already uses for them. */
export const HC_KEYS = ['kcal', 'protein', 'carbs', 'fat', 'sugars', 'satfat', 'fibre', 'sodium', 'potassium', 'calcium', 'iron', 'magnesium', 'zinc', 'phosphorus', 'copper', 'manganese', 'vitA', 'vitC', 'vitD', 'vitE', 'vitK', 'vitB1', 'vitB2', 'vitB3', 'vitB5', 'vitB6', 'vitB7', 'folate', 'vitB12', 'iodine', 'selenium', 'chromium', 'molybdenum', 'chloride'];

// Used when a meal's foods have no time
const DEFAULT_TIME = { breakfast: '08:00', lunch: '13:00', dinner: '19:00', snacks: '16:00', supplements: '09:00' };

/** The day as the Android bridge expects it (pure, so it can be tested). */
export function healthConnectDay(date, entries, waterMl = 0) {
  const groups = [...MEALS.map((m) => ({ key: m.key, label: m.label })), { key: 'supplements', label: 'Supplements' }];
  const inMeal = (e, key) => (key === 'supplements' ? !MEALS.some((m) => m.key === e.meal) : e.meal === key);
  const meals = groups.map(({ key, label }) => {
    const list = entries.filter((e) => inMeal(e, key));
    if (!list.length) return { key, label, has: false };
    const t = totals(list);
    const times = list.map((e) => e.time).filter((x) => /^\d{2}:\d{2}$/.test(x || '')).sort();
    const start = times[0] || DEFAULT_TIME[key];
    const end = times.at(-1) || start;
    const n = {};
    for (const k of HC_KEYS) {
      const v = t[k]?.value;
      if (v > 0) n[k] = Math.round(v * 100) / 100;
    }
    return { key, label, has: true, start, end, n };
  });
  return { date, meals, waterMl: Math.round(Number(waterMl) || 0) };
}

export const isAndroidApp = () => typeof window !== 'undefined' && !!window.PithosAndroid;

export function healthConnectStatus() {
  try { return window.PithosAndroid.status(); } catch { return 'unavailable'; }
}

/** Send a day; resolves with { ok, message } once Health Connect has answered. */
export function sendDay(day) {
  return new Promise((resolve) => {
    // The first time, Health Connect asks for permission, which can take a while
    const timer = setTimeout(() => resolve({ ok: false, message: 'No answer from Health Connect. Try again.' }), 5 * 60 * 1000);
    window.__pithosHealthDone = (r) => { clearTimeout(timer); resolve(r || { ok: false, message: '' }); };
    try { window.PithosAndroid.send(JSON.stringify(day)); } catch (e) { clearTimeout(timer); resolve({ ok: false, message: String(e) }); }
  });
}

/** Whether this version of the Android app can read back and open Health Connect. */
export const canCheck = () => isAndroidApp() && typeof window.PithosAndroid.check === 'function';

/** What Pithos has stored in Health Connect for a day: { ok, message, meals: [{ name, time, kcal, protein }], waterMl }. */
export function checkDay(date) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, message: 'No answer from Health Connect. Try again.' }), 5 * 60 * 1000);
    window.__pithosHealthCheck = (r) => { clearTimeout(timer); resolve(r || { ok: false, message: '' }); };
    try { window.PithosAndroid.check(date); } catch (e) { clearTimeout(timer); resolve({ ok: false, message: String(e) }); }
  });
}

export function openHealthConnect() {
  try { window.PithosAndroid.openSettings(); } catch { /* older app */ }
}

export function appVersion() {
  try { return window.PithosAndroid.version?.() || ''; } catch { return ''; }
}
