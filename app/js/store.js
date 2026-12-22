// App-level data operations on top of IndexedDB.
import * as db from './db.js';
import { defaultSettings, normNutrients, applyLink, MICROS, MICROS_VERSION, ALL_KEYS, CORE_MICROS } from './nutrients.js';
import { lookup } from './fooddb.js';

// ---------- settings ----------
let settingsCache = null;
export async function getSettings() {
  if (settingsCache) return settingsCache;
  const saved = (await db.get('kv', 'settings')) || {};
  const d = defaultSettings();
  // Targets changed in v2: older saved targets are replaced by the new defaults.
  const fresh = (saved.microsVersion || 1) < MICROS_VERSION;
  settingsCache = {
    ...d,
    ...saved,
    micros: { ...d.micros, ...(fresh ? {} : saved.micros || {}) },
    upper: { ...d.upper, ...(fresh ? {} : saved.upper || {}) },
    microsVersion: MICROS_VERSION,
  };
  if (fresh && saved.micros) await db.put('kv', settingsCache, 'settings');
  await goalHistory(); // capture the goals as they are, before anything changes them
  return settingsCache;
}
/** Tracked micronutrient keys, from the loaded settings (Core until they've loaded). */
export function trackedKeys() {
  return new Set(settingsCache?.tracked || CORE_MICROS);
}
export async function saveSettings(s) {
  settingsCache = s;
  await db.put('kv', s, 'settings');
  await recordGoals(s);
}
export function resetCache() {
  settingsCache = null;
  historyCache = null;
}

// ---------- goals per day ----------
// Goals are remembered by day: a change applies from the day it's made onwards,
// and earlier days keep the goals they had (so "on target yesterday" stays true).
// Stored in kv 'goalHistory' as [{ from: 'YYYY-MM-DD', goals }], oldest first.
const GOAL_KEYS = ['kcal', 'protein', 'carbs', 'fat', 'sugars', 'satfat', 'water', 'micros', 'upper', 'tracked', 'trackedSince'];
const pickGoals = (s) => JSON.parse(JSON.stringify(Object.fromEntries(GOAL_KEYS.map((k) => [k, s[k] ?? null]))));
const localKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const BEGINNING = '0000-01-01';
let historyCache = null;

async function goalHistory() {
  if (historyCache) return historyCache;
  let h = await db.get('kv', 'goalHistory');
  if (!Array.isArray(h) || !h.length) {
    // First run with goal history: today's goals apply to every earlier day.
    h = [{ from: BEGINNING, goals: pickGoals(await getSettings()) }];
    await db.put('kv', h, 'goalHistory');
  }
  historyCache = h.slice().sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  return historyCache;
}

/** Settings with the goals that applied on `date` (pure; `history` oldest first). */
export function goalsAt(history, settings, date) {
  let g = null;
  for (const h of history) if (h.from <= date) g = h.goals; else break;
  if (!g) g = history[0]?.goals;
  if (!g) return settings;
  const out = { ...settings };
  for (const k of GOAL_KEYS) if (g[k] !== null && g[k] !== undefined) out[k] = g[k];
  // Nutrients added since that snapshot fall back to today's values.
  out.micros = { ...settings.micros, ...(g.micros || {}) };
  out.upper = { ...settings.upper, ...(g.upper || {}) };
  return out;
}

/** The settings (goals, targets, tracked nutrients) that applied on a given day. */
export async function settingsFor(date) {
  const [s, h] = await Promise.all([getSettings(), goalHistory()]);
  return date >= localKey() ? s : goalsAt(h, s, date);
}

/** A synchronous date -> settings lookup, for code that walks many days (Trends). */
export async function goalsByDate() {
  const [s, h] = await Promise.all([getSettings(), goalHistory()]);
  const today = localKey();
  return (date) => (date >= today ? s : goalsAt(h, s, date));
}

async function recordGoals(s) {
  const h = (await goalHistory()).slice();
  const today = localKey();
  const now = pickGoals(s);
  if (JSON.stringify(pickGoals(goalsAt(h, s, today))) === JSON.stringify(now) && h.some((x) => x.from <= today)) return;
  const next = h.filter((x) => x.from < today);
  next.push({ from: today, goals: now });
  historyCache = next;
  await db.put('kv', next, 'goalHistory');
}

// ---------- seed ----------
// Label values per `amount` g/ml -> per 100. `extra` values are already per 100.
const per = (amount, kcal, protein, carbs, fat, extra = {}) => {
  const f = 100 / amount;
  const r = (v) => Math.round(v * f * 100) / 100;
  return normNutrients({ kcal: r(kcal), protein: r(protein), carbs: r(carbs), fat: r(fat), ...extra });
};

export const PRESETS = [
  { id: 'p-fage0', name: 'Fage Total 0% Greek yoghurt', brand: 'Fage', unit: 'g', per100: per(100, 57, 10.3, 3, 0, { sodium: 40 }), link: 'S03', servings: [] },
  { id: 'p-impact', name: 'Impact Whey + Collagen protein powder', brand: '', unit: 'g', per100: per(25, 96, 20, 2.6, 0.7), link: 'S09', servings: [{ label: '1 scoop', amount: 25 }] },
  { id: 'p-lizis', name: "Lizi's protein granola", brand: "Lizi's", unit: 'g', per100: per(100, 442, 26.9, 40.7, 17.6), link: 'S10', servings: [] },
  { id: 'p-flax', name: 'Ground flaxseed', brand: '', unit: 'g', per100: per(100, 514, 18.3, 1.6, 42.2), link: 'S04', servings: [{ label: '3 tsp', amount: 7 }] },
  { id: 'p-pb', name: 'Morrisons 100% smooth peanut butter', brand: 'Morrisons', unit: 'g', per100: per(32, 196, 6.4, 6.4, 15, { sodium: 5 }), link: 'S05', servings: [{ label: '1 portion', amount: 32 }] },
  { id: 'p-pbpowder', name: 'Peanut butter powder', brand: '', unit: 'g', per100: per(16, 71, 8, 5, 2), link: 'S06', servings: [{ label: '2 tbsp', amount: 16 }] },
  { id: 'p-spirulina', name: 'Naturya spirulina powder', brand: 'Naturya', unit: 'g', per100: per(100, 345, 67, 15, 0.9), link: 'S07', servings: [{ label: '1 tsp', amount: 3 }] },
  { id: 'p-oatmilk', name: 'Plenish oat milk', brand: 'Plenish', unit: 'ml', per100: per(100, 33, 0.6, 6.6, 0.3), link: 'S08', servings: [] },
  { id: 'p-rasp', name: 'Raspberries, raw', brand: '', unit: 'g', source: 'generic', genericId: 'S01', servings: [{ label: '1 portion', amount: 80 }] },
  { id: 'p-blue', name: 'Blueberries, raw', brand: '', unit: 'g', source: 'generic', genericId: 'S02', servings: [{ label: '1 portion', amount: 80 }] },
];

export async function seedIfNeeded() {
  if (!(await db.get('kv', 'seeded'))) {
    for (const p of PRESETS) {
      await db.put('foods', { source: 'preset', favourite: true, createdAt: Date.now(), ...p });
    }
    await db.put('kv', true, 'seeded');
    await db.put('kv', DATA_VERSION, 'dataVersion');
  }
}

const DATA_VERSION = 6;

/**
 * Upgrades stored data. Needs the food database loaded.
 * v2: new nutrients (B12, iodine, selenium, omega-3s, sodium) added to preset foods.
 * v3: fill "no data" gaps in logged entries from the (fixed) food database - the
 *     first CoFID build had no minerals. Values that already exist are never changed.
 * v4: sugars and saturated fat added; filled into logged entries the same way.
 * v5: foods saved by starring a one-off logged food were stored without nutrition;
 *     restore it from the most recent entry of that food.
 * v6: medications added. An existing install gets its owner's doxycycline (1 tablet every
 *     morning, ongoing, from the upgrade day) so it's there to adjust. New installs start empty.
 */
export async function migrateIfNeeded() {
  const from = (await db.get('kv', 'dataVersion')) || 1;
  if (from >= DATA_VERSION) return;
  if (from < 2) {
    for (const p of PRESETS) {
      const f = await db.get('foods', p.id);
      if (!f || !f.per100 || !p.per100) continue;
      f.per100 = { ...p.per100, ...Object.fromEntries(Object.entries(f.per100).filter(([, v]) => v !== null && v !== undefined)) };
      await db.put('foods', f);
    }
  }
  if (from < 5) {
    const entries = (await db.getAll('entries')).filter((e) => e.per100 && e.per100.kcal !== null && e.per100.kcal !== undefined).sort((a, b) => b.ts - a.ts);
    for (const f of await db.getAll('foods')) {
      if (f.source === 'generic' || (f.per100 && f.per100.kcal !== null && f.per100.kcal !== undefined)) continue;
      const e = entries.find((x) => x.foodId === f.id) || entries.find((x) => !x.foodId && x.name === f.name && (x.brand || '') === (f.brand || ''));
      if (!e) continue;
      f.per100 = normNutrients(e.per100);
      if (f.source === 'entry' || !f.source) f.source = 'custom';
      await db.put('foods', f);
      if (!e.foodId) { e.foodId = f.id; await db.put('entries', e); }
    }
  }
  if (from < 6 && (await db.get('kv', 'medications')) === undefined) {
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await db.put('kv', [{ id: 'm-doxycycline', name: 'Doxycycline', dose: '1 tablet', times: ['morning'], freq: { type: 'daily' }, start: today, end: null, notes: '' }], 'medications');
  }
  for (const e of await db.getAll('entries')) {
    if (!e.foodId) continue;
    const f = await db.get('foods', e.foodId);
    if (!f) continue;
    const r = resolve(f);
    let changed = false;
    for (const k of ALL_KEYS) {
      if ((e.per100[k] === null || e.per100[k] === undefined) && r.per100[k] !== null && r.per100[k] !== undefined) {
        e.per100[k] = r.per100[k];
        if (r.estimated.includes(k)) e.estimated = [...new Set([...(e.estimated || []), k])];
        changed = true;
      } else if (e.per100[k] === undefined) {
        e.per100[k] = null;
        changed = true;
      }
    }
    if (changed) await db.put('entries', e);
  }
  await db.put('kv', DATA_VERSION, 'dataVersion');
}

// ---------- foods ----------
/** Resolve a food's nutrients: generic foods are read live from the dataset, links fill missing micros. */
export function resolve(food) {
  if (food.source === 'generic') {
    const g = lookup(food.genericId);
    return { per100: g ? g.per100 : normNutrients({}), estimated: [], generic: g };
  }
  const linked = food.link ? lookup(food.link) : null;
  const r = applyLink(food.per100, linked?.per100);
  return { ...r, linkedFood: linked };
}

export const getFoods = () => db.getAll('foods');
export const getFood = (id) => db.get('foods', id);
export async function saveFood(food) {
  if (!food.id) food.id = 'f-' + db.uid();
  if (!food.createdAt) food.createdAt = Date.now();
  await db.put('foods', food);
  return food;
}
export const deleteFood = (id) => db.del('foods', id);

/**
 * Foods shown in "My foods": ones you made, scanned, saved or starred. UK-database foods
 * that were only stored because you logged them stay out (they're in Recent instead).
 */
export const isMine = (f) => !!(f && f.id && (f.favourite || f.mine || f.source !== 'generic'));

/** My foods order: starred first, then most recently used, then A–Z. */
export const byMine = (a, b) => (b.favourite ? 1 : 0) - (a.favourite ? 1 : 0) || (b.lastUsed || 0) - (a.lastUsed || 0) || a.name.localeCompare(b.name);

/** Persist a transient search result (generic or Open Food Facts) so it can be favourited / linked. */
export async function persistFood(food) {
  if (food.id) return food;
  const all = await getFoods();
  const existing = all.find((f) =>
    (food.source === 'generic' && f.source === 'generic' && f.genericId === food.genericId) ||
    (food.barcode && f.barcode === food.barcode));
  if (existing) return existing;
  return saveFood({ ...food, favourite: !!food.favourite });
}

export function defaultAmount(food) {
  if (food.lastAmount) return { amount: food.lastAmount, servingLabel: food.lastServing || null, qty: food.lastQty || null };
  if (food.servings?.length) return { amount: food.servings[0].amount, servingLabel: food.servings[0].label, qty: 1 };
  return { amount: 100, servingLabel: null, qty: null };
}

// ---------- body ----------
// Weigh-ins in kv 'body': [{ date, weight (kg), fat (% or null), ts }], one per date.
// The profile (kv 'profile') holds what the targets need: { sex, birthYear, heightCm,
// activity, goalWeight (kg), pace (kg/week), units: 'kg' | 'st' }. Both are in backups.
export const getBody = async () => (await db.get('kv', 'body')) || [];
export async function saveWeighIn(e) {
  const list = (await getBody()).filter((x) => x.date !== e.date);
  list.push({ date: e.date, weight: e.weight ?? null, fat: e.fat ?? null, ts: Date.now() });
  list.sort((a, b) => (a.date < b.date ? -1 : 1));
  await db.put('kv', list, 'body');
}
export async function deleteWeighIn(date) {
  await db.put('kv', (await getBody()).filter((x) => x.date !== date), 'body');
}
export const getProfile = async () => ({ sex: null, birthYear: null, heightCm: null, activity: 'light', goalWeight: null, pace: -0.5, units: 'kg', ...((await db.get('kv', 'profile')) || {}) });
export const saveProfile = (p) => db.put('kv', p, 'profile');

// ---------- medications ----------
// Kept apart from food: they never count towards nutrients. The taken log is per day:
// { 'YYYY-MM-DD': { medId: ['morning', ...] } }. Both are in kv, so backups include them.
export const getMedications = async () => (await db.get('kv', 'medications')) || [];
export const saveMedications = (list) => db.put('kv', list, 'medications');
export const getMedLog = async () => (await db.get('kv', 'medLog')) || {};
export const saveMedLog = (log) => db.put('kv', log, 'medLog');

// ---------- supplements ----------
// The list lives in kv (so it's in backups). Taking one logs an entry with meal
// 'supplements': it isn't shown in a meal, but its nutrients count towards the day.
export const getSupplements = async () => (await db.get('kv', 'supplements')) || [];
export const saveSupplements = (list) => db.put('kv', list, 'supplements');

/** Nutrients for one dose: what you listed, and 0 for everything else (not "no data"). */
export function supplementNutrients(given = {}) {
  return Object.fromEntries(ALL_KEYS.map((k) => [k, Number.isFinite(given[k]) ? given[k] : 0]));
}

export async function takeSupplement(s, date) {
  const e = {
    id: 'e-' + db.uid(), date, meal: 'supplements', foodId: null, suppId: s.id,
    name: s.name, brand: '', unit: 'g', amount: 100, servingLabel: s.dose || 'dose', qty: 1, time: nowTime(),
    per100: supplementNutrients(s.nutrients), estimated: [], recipe: null, ts: Date.now(),
  };
  await db.put('entries', e);
  return e;
}

// ---------- entries ----------
export const entriesFor = (date) => db.byDate('entries', date);
export const entriesBetween = (from, to) => db.byDateRange('entries', from, to);

/** The current time as "HH:MM" (24-hour), the default time for anything logged. */
export function nowTime(d = new Date()) {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
/** Order within a meal: by the time eaten, then by when it was logged (older entries have no time). */
export function byTime(a, b) {
  if (a.time && b.time && a.time !== b.time) return a.time < b.time ? -1 : 1;
  return (a.ts || 0) - (b.ts || 0);
}

export function makeEntry(food, { date, meal, amount, servingLabel = null, qty = null, recipe = null, time = nowTime() }) {
  const { per100, estimated } = resolve(food);
  return {
    id: 'e-' + db.uid(),
    date,
    meal,
    foodId: food.id || null,
    name: food.name,
    brand: food.brand || '',
    unit: food.unit || 'g',
    amount: Number(amount),
    servingLabel,
    qty,
    per100,
    estimated,
    recipe,
    time,
    ts: Date.now(),
  };
}

export async function logFood(food, opts) {
  const entry = makeEntry(food, opts);
  await db.put('entries', entry);
  if (food.id) {
    const f = await getFood(food.id);
    if (f) {
      f.lastAmount = entry.amount;
      f.lastServing = opts.servingLabel || null;
      f.lastQty = opts.qty || null;
      f.lastUsed = Date.now();
      await db.put('foods', f);
    }
  }
  return entry;
}
export const saveEntry = (e) => db.put('entries', e);

/** Copy logged entries to another day / meal (new ids, same foods, amounts and nutrition). */
export async function copyEntries(list, { date, meal }) {
  let ts = Date.now();
  const out = [];
  for (const e of list) {
    const c = { ...e, id: 'e-' + db.uid(), date, meal, ts: ts++ };
    await db.put('entries', c);
    out.push(c);
  }
  return out;
}
export const deleteEntry = (id) => db.del('entries', id);

/** After linking a food, refresh the micronutrient estimates on all its logged entries. */
export async function relinkEntries(food) {
  const all = await db.getAll('entries');
  const { per100, estimated } = resolve(food);
  let n = 0;
  for (const e of all) {
    if (e.foodId !== food.id) continue;
    e.per100 = per100;
    e.estimated = estimated;
    await db.put('entries', e);
    n++;
  }
  return n;
}

// ---------- recipes (saved meals) ----------
export const getRecipes = () => db.getAll('recipes');
export async function saveRecipe(r) {
  if (!r.id) r.id = 'r-' + db.uid();
  await db.put('recipes', r);
  return r;
}
export const deleteRecipe = (id) => db.del('recipes', id);

/** Resolve a recipe item to a food object (stored food, or a generic food by id). */
export async function itemFood(item) {
  if (item.foodId) {
    const f = await getFood(item.foodId);
    if (f) return f;
  }
  if (item.genericId) {
    const g = lookup(item.genericId);
    if (g) return { source: 'generic', genericId: g.id, name: g.name, unit: 'g' };
  }
  return item.snapshot ? { ...item.snapshot } : null;
}

export async function logRecipe(recipe, { date, meal, amounts, time = nowTime() }) {
  const created = [];
  for (let i = 0; i < recipe.items.length; i++) {
    const item = recipe.items[i];
    const food = await itemFood(item);
    if (!food) continue;
    const amount = amounts?.[i] ?? item.amount;
    if (!(amount > 0)) continue;
    const e = makeEntry(food, { date, meal, amount, recipe: recipe.name, time });
    await db.put('entries', e);
    created.push(e);
  }
  return created;
}

// ---------- planner & pantry ----------
// Kept in kv (so they're in backups): the pantry list, the plan by date, and the
// shopping list's manual items and ticks.
export const getPantry = async () => (await db.get('kv', 'pantry')) || [];
export const savePantry = (list) => db.put('kv', list, 'pantry');
export const getPlan = async () => (await db.get('kv', 'plan')) || {};
export const savePlan = (plan) => db.put('kv', plan, 'plan');
export const getShopping = async () => ({ manual: [], ticked: {}, ...((await db.get('kv', 'shopping')) || {}) });
export const saveShopping = (s) => db.put('kv', s, 'shopping');
export const newId = (prefix = 'p') => `${prefix}-${db.uid()}`;

// ---------- gut log ----------
export const getGut = () => db.getAll('gut');
export const gutBetween = (from, to) => db.byDateRange('gut', from, to);
export async function saveGut(e) {
  if (!e.id) e.id = 'g-' + db.uid();
  if (!e.createdAt) e.createdAt = Date.now();
  await db.put('gut', e);
  return e;
}
export const deleteGut = (id) => db.del('gut', id);

// ---------- water ----------
export const waterFor = (date) => db.byDate('water', date);
export async function addWater(date, ml) {
  const w = { id: 'w-' + db.uid(), date, ml: Number(ml), ts: Date.now() };
  await db.put('water', w);
  return w;
}
export const deleteWater = (id) => db.del('water', id);

export { MICROS };
