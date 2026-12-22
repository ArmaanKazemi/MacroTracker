// Body tracking maths (pure, no storage or DOM, so it can be unit-tested):
// weight units, BMI, energy needs, a suggested calorie and macro target, the weight
// trend, and predictions of when a goal weight will be reached.

// ---------- units ----------
export const KG_PER_LB = 0.45359237;
/** kg -> { st, lb } (lb to one decimal) */
export function kgToStLb(kg) {
  const totalLb = kg / KG_PER_LB;
  let st = Math.floor(totalLb / 14);
  let lb = Math.round((totalLb - st * 14) * 10) / 10;
  if (lb >= 14) { st += 1; lb = 0; }
  return { st, lb };
}
export const stLbToKg = (st, lb) => ((Number(st) || 0) * 14 + (Number(lb) || 0)) * KG_PER_LB;
/** "72.4 kg" or "11 st 5.6 lb" */
export function fmtWeight(kg, units = 'kg', { signed = false } = {}) {
  if (kg === null || kg === undefined || Number.isNaN(kg)) return '—';
  const sign = signed && kg > 0 ? '+' : signed && kg < 0 ? '−' : '';
  const a = Math.abs(kg);
  if (units === 'st') {
    if (signed) return `${sign}${(Math.round((a / KG_PER_LB) * 10) / 10).toLocaleString('en-GB')} lb`;
    const { st, lb } = kgToStLb(a);
    return `${st} st ${lb.toLocaleString('en-GB')} lb`;
  }
  return `${sign}${(Math.round(a * 10) / 10).toLocaleString('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg`;
}

// ---------- BMI ----------
export function bmi(kg, heightCm) {
  if (!kg || !heightCm) return null;
  const m = heightCm / 100;
  return Math.round((kg / (m * m)) * 10) / 10;
}
export function bmiCategory(b) {
  if (b === null || b === undefined) return null;
  if (b < 18.5) return { key: 'under', label: 'Underweight' };
  if (b < 25) return { key: 'healthy', label: 'Healthy' };
  if (b < 30) return { key: 'over', label: 'Overweight' };
  return { key: 'obese', label: 'Obese' };
}
/** Weight range for a healthy BMI (18.5–24.9) at this height. */
export function healthyRange(heightCm) {
  if (!heightCm) return null;
  const m2 = (heightCm / 100) ** 2;
  return [Math.round(18.5 * m2 * 10) / 10, Math.round(24.9 * m2 * 10) / 10];
}

// ---------- energy ----------
export const ACTIVITY = [
  { key: 'sedentary', label: 'Mostly sitting', note: 'desk job, little exercise', factor: 1.2 },
  { key: 'light', label: 'Lightly active', note: 'exercise 1–3 days a week', factor: 1.375 },
  { key: 'moderate', label: 'Active', note: 'exercise 3–5 days a week', factor: 1.55 },
  { key: 'very', label: 'Very active', note: 'hard exercise 6–7 days a week', factor: 1.725 },
  { key: 'extra', label: 'Extremely active', note: 'physical job and training', factor: 1.9 },
];
export const KCAL_PER_KG = 7700; // energy in 1 kg of body weight, roughly

/** Resting energy (Mifflin–St Jeor), kcal a day. */
export function bmr({ sex, age, heightCm }, kg) {
  if (!kg || !heightCm || !age) return null;
  return Math.round(10 * kg + 6.25 * heightCm - 5 * age + (sex === 'female' ? -161 : 5));
}
/** Everyday energy use (resting × activity), kcal a day. */
export function tdee(profile, kg) {
  const b = bmr(profile, kg);
  if (b === null) return null;
  const f = (ACTIVITY.find((a) => a.key === profile.activity) || ACTIVITY[1]).factor;
  return Math.round(b * f);
}
/** Lowest daily target suggested without medical supervision. */
export const kcalFloor = (sex) => (sex === 'female' ? 1200 : 1500);

/**
 * Suggested daily target. pace: kg per week (negative to lose, positive to gain).
 * Protein 1.6 g per kg (2.0 while losing, to keep muscle), fat about 30% of calories
 * (at least 0.6 g per kg), carbs the rest.
 */
export function suggestTargets(profile, kg) {
  const burn = tdee(profile, kg);
  if (burn === null) return null;
  const pace = Number(profile.pace) || 0;
  let kcal = Math.round((burn + (pace * KCAL_PER_KG) / 7) / 10) * 10;
  const floor = kcalFloor(profile.sex);
  const atFloor = kcal < floor;
  if (atFloor) kcal = floor;
  const protein = Math.round(kg * (pace < 0 ? 2.0 : 1.6));
  const fat = Math.round(Math.max(kg * 0.6, (kcal * 0.3) / 9));
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { kcal, protein, carbs, fat, burn, atFloor, pace: atFloor ? ((kcal - burn) * 7) / KCAL_PER_KG : pace };
}

// ---------- trend and predictions ----------
const toDate = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / 86400000);
export const addDays = (ymd, n) => { const dt = toDate(ymd); dt.setUTCDate(dt.getUTCDate() + n); return dt.toISOString().slice(0, 10); };

/**
 * Smoothed weight: an exponential moving average that allows for gaps between weigh-ins
 * (a day's weight moves the trend 10% of the way, more after a gap). Returns
 * [{ date, weight, trend }] sorted by date, one per weigh-in.
 */
export function weightTrend(entries) {
  const list = entries.filter((e) => e.weight > 0).sort((a, b) => (a.date < b.date ? -1 : 1));
  let t = null, last = null;
  return list.map((e) => {
    if (t === null) t = e.weight;
    else {
      const gap = Math.max(1, daysBetween(last, e.date));
      const a = 1 - 0.9 ** gap;
      t += a * (e.weight - t);
    }
    last = e.date;
    return { date: e.date, weight: e.weight, trend: Math.round(t * 100) / 100 };
  });
}

/** Rate of change in kg per week: least-squares slope of the weigh-ins over the last `days` days
 * (the raw weights, which have no lag; noise averages out over the fit). */
export function weeklyRate(trend, today, days = 28) {
  const pts = trend.filter((p) => daysBetween(p.date, today) <= days && daysBetween(p.date, today) >= 0);
  if (pts.length < 2 || daysBetween(pts[0].date, pts.at(-1).date) < 6) return null;
  const xs = pts.map((p) => daysBetween(pts[0].date, p.date)), ys = pts.map((p) => p.weight);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let num = 0, den = 0;
  for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  return den ? Math.round((num / den) * 7 * 100) / 100 : null;
}

/** When the goal weight is reached at `rate` kg/week from `kg` on `from`; null if never (wrong way or no change). */
export function reachDate(kg, goal, rate, from) {
  if (!goal || !rate || kg === null) return null;
  const diff = goal - kg;
  if (Math.abs(diff) < 0.05) return from;
  if (Math.sign(diff) !== Math.sign(rate)) return null;
  const days = Math.ceil((diff / rate) * 7);
  return days > 365 * 5 ? null : addDays(from, days);
}

/**
 * Expected weekly change from what's actually been eaten: average calories over the
 * days with food logged, against everyday energy use.
 */
export function rateFromIntake(avgKcal, burn) {
  if (!avgKcal || !burn) return null;
  return Math.round((((avgKcal - burn) * 7) / KCAL_PER_KG) * 100) / 100;
}

/** Projected weights from `from` along `rate` until the goal (or `maxDays`), weekly points. */
export function projection(kg, goal, rate, from, maxDays = 365) {
  if (kg === null || !rate) return [];
  const end = reachDate(kg, goal, rate, from);
  const days = end ? Math.min(maxDays, daysBetween(from, end)) : maxDays;
  const out = [];
  for (let d = 0; d <= days; d += 7) out.push({ date: addDays(from, d), weight: Math.round((kg + (rate * d) / 7) * 100) / 100 });
  const reached = end && daysBetween(from, end) <= maxDays;
  if (out.at(-1)?.date !== addDays(from, days)) out.push({ date: addDays(from, days), weight: reached ? goal : Math.round((kg + (rate * days) / 7) * 100) / 100 });
  return out;
}
