// Body maths: units, BMI, energy, suggested targets, trend, rate and predictions.
import assert from 'node:assert/strict';
import { kgToStLb, stLbToKg, fmtWeight, bmi, bmiCategory, healthyRange, bmr, tdee, suggestTargets, weightTrend, weeklyRate, reachDate, rateFromIntake, projection, addDays } from '../app/js/body.js';

// Units
assert.deepEqual(kgToStLb(72.4), { st: 11, lb: 5.6 });
assert.ok(Math.abs(stLbToKg(11, 5.6) - 72.4) < 0.05);
assert.equal(fmtWeight(72.44), '72.4 kg');
assert.equal(fmtWeight(72.4, 'st'), '11 st 5.6 lb');
assert.equal(fmtWeight(-0.5, 'kg', { signed: true }), '−0.5 kg');
assert.equal(fmtWeight(null), '—');

// BMI
assert.equal(bmi(72.4, 175), 23.6);
assert.equal(bmiCategory(23.6).label, 'Healthy');
assert.equal(bmiCategory(18.4).key, 'under');
assert.equal(bmiCategory(27).key, 'over');
assert.equal(bmiCategory(31).key, 'obese');
assert.deepEqual(healthyRange(175), [56.7, 76.3]);

// Energy (Mifflin–St Jeor): man, 30, 175 cm, 80 kg = 800 + 1093.75 - 150 + 5 = 1749
const man = { sex: 'male', age: 30, heightCm: 175, activity: 'moderate', pace: -0.5 };
assert.equal(bmr(man, 80), 1749);
assert.equal(tdee(man, 80), Math.round(1749 * 1.55));
// Losing 0.5 kg a week: 550 kcal a day under, protein 2 g/kg
const s = suggestTargets(man, 80);
assert.equal(s.kcal, Math.round((2711 - 550) / 10) * 10);
assert.equal(s.protein, 160);
assert.equal(s.fat, Math.round((s.kcal * 0.3) / 9));
assert.equal(s.carbs, Math.round((s.kcal - 160 * 4 - s.fat * 9) / 4));
assert.equal(s.atFloor, false);
// Never below the floor (woman, 1200)
const small = suggestTargets({ sex: 'female', age: 60, heightCm: 155, activity: 'sedentary', pace: -1 }, 55);
assert.equal(small.kcal, 1200);
assert.equal(small.atFloor, true);
assert.ok(small.pace > -1, 'the real pace at the floor is slower');
// Maintaining: protein 1.6 g/kg
assert.equal(suggestTargets({ ...man, pace: 0 }, 80).protein, 128);
assert.equal(suggestTargets({ ...man, age: null }, 80), null, 'needs age, height and weight');

// Trend: smooths day-to-day noise, sorted, gaps allowed
const days = ['2026-12-01', '2026-12-02', '2026-12-04', '2026-12-08'];
const tr = weightTrend([{ date: days[2], weight: 79 }, { date: days[0], weight: 80 }, { date: days[1], weight: 81 }, { date: days[3], weight: 78 }, { date: '2026-12-09', weight: null }]);
assert.deepEqual(tr.map((p) => p.date), days);
assert.equal(tr[0].trend, 80);
assert.equal(tr[1].trend, 80.1);
assert.ok(tr[3].trend < tr[2].trend && tr[3].trend > 78, 'moves towards new weights, not all the way');

// Rate: steady 0.1 kg a day down = -0.7 kg a week
const steady = weightTrend(Array.from({ length: 29 }, (_, i) => ({ date: addDays('2026-11-01', i), weight: 90 - i * 0.1 })));
const r = weeklyRate(steady, '2026-11-29');
assert.ok(r < -0.6 && r > -0.8, `rate ${r}`);
assert.equal(weeklyRate(steady.slice(0, 3), '2026-11-03'), null, 'needs at least a week');

// Reaching the goal
assert.equal(reachDate(80, 75, -0.5, '2026-12-01'), addDays('2026-12-01', 70));
assert.equal(reachDate(80, 75, 0.5, '2026-12-01'), null, 'going the wrong way');
assert.equal(reachDate(80, 75, 0, '2026-12-01'), null);
assert.equal(reachDate(75.02, 75, -0.5, '2026-12-01'), '2026-12-01');
// From what's eaten: 500 kcal a day under = -0.45 kg a week
assert.equal(rateFromIntake(2000, 2500), -0.45);
// Projection to the goal, weekly points
const pr = projection(80, 78, -0.5, '2026-12-01');
assert.equal(pr[0].weight, 80);
assert.equal(pr.at(-1).date, addDays('2026-12-01', 28));
assert.equal(pr.at(-1).weight, 78);
// Cut short before the goal: the last point stays on the line (no jump to the goal)
const cut = projection(80, 70, -0.5, '2026-12-01', 30);
assert.equal(cut.at(-1).date, addDays('2026-12-01', 30));
assert.ok(Math.abs(cut.at(-1).weight - (80 - 0.5 * 30 / 7)) < 0.01);
console.log('body: all assertions passed');
