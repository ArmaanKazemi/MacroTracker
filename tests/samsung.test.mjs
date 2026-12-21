// Samsung Health (Health Connect) day payload: meals, times, totals, water.
import assert from 'node:assert/strict';
import { healthConnectDay } from '../app/js/samsung.js';

const per = (kcal, protein, carbs, fat, extra = {}) => ({ kcal, protein, carbs, fat, sugars: null, satfat: null, ...extra });
const entries = [
  { meal: 'breakfast', time: '08:40', amount: 200, per100: per(60, 10, 4, 0.2, { calcium: 110 }) },
  { meal: 'breakfast', time: '07:55', amount: 50, per100: per(400, 10, 60, 10) },
  { meal: 'dinner', amount: 100, per100: per(150, 20, 0, 7, { sodium: 300 }) },
  { meal: 'supplements', amount: 100, per100: per(0, 0, 0, 0, { vitD: 25 }) },
];
const day = healthConnectDay('2026-12-21', entries, 1750.4);
assert.equal(day.date, '2026-12-21');
assert.equal(day.waterMl, 1750);
assert.deepEqual(day.meals.map((m) => [m.key, m.has]), [['breakfast', true], ['lunch', false], ['dinner', true], ['snacks', false], ['supplements', true]]);
const b = day.meals[0];
assert.equal(b.label, 'Breakfast');
assert.equal(b.start, '07:55', 'from the earliest food');
assert.equal(b.end, '08:40', 'to the latest food');
assert.deepEqual(b.n, { kcal: 320, protein: 25, carbs: 38, fat: 5.4, calcium: 220 });
assert.ok(!('sugars' in b.n), 'unknown values are left out, not sent as 0');
const d = day.meals[2];
assert.equal(d.start, '19:00', 'no times: a sensible default for the meal');
assert.equal(d.n.sodium, 300);
assert.deepEqual(day.meals[4].n, { vitD: 25 });
// Nothing logged: every meal empty (so earlier records get removed), no water
assert.ok(healthConnectDay('2026-12-22', [], 0).meals.every((m) => !m.has));
console.log('samsung: all assertions passed');
