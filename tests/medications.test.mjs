// Medications schedule maths: due days, doses per day, text, days left, taken log.
import assert from 'node:assert/strict';
import { isDueOn, dosesOn, scheduleText, daysLeft, endFor, toggleTaken, isTaken, addDays } from '../app/js/medications.js';

const doxy = { id: 'm1', name: 'Doxycycline', dose: '1 tablet', times: ['morning'], freq: { type: 'daily' }, start: '2026-12-04', end: null };
assert.equal(isDueOn(doxy, '2026-12-04'), true);
assert.equal(isDueOn(doxy, '2026-12-03'), false, 'not before it starts');
assert.equal(isDueOn(doxy, '2027-06-01'), true, 'ongoing');
assert.equal(scheduleText(doxy), '1 tablet · morning, every day');
assert.equal(daysLeft(doxy, '2026-12-04'), null);

// A course: 14 days from the 4th ends on the 17th (both included)
const course = { ...doxy, end: endFor('2026-12-04', 14) };
assert.equal(course.end, '2026-12-17');
assert.equal(endFor('2026-12-04', 2, 'weeks'), '2026-12-17');
assert.equal(isDueOn(course, '2026-12-17'), true);
assert.equal(isDueOn(course, '2026-12-18'), false);
assert.equal(daysLeft(course, '2026-12-04'), 14);
assert.equal(daysLeft(course, '2026-12-17'), 1);
assert.equal(daysLeft(course, '2026-12-20'), 0);
assert.equal(endFor('2026-12-04', 0), null);

// Twice a day, every other day
const alt = { id: 'm2', name: 'X', dose: '2 tablets', times: ['night', 'morning'], freq: { type: 'every', n: 2 }, start: '2026-12-01', end: null };
assert.equal(isDueOn(alt, '2026-12-03'), true);
assert.equal(isDueOn(alt, '2026-12-04'), false);
assert.equal(scheduleText(alt), '2 tablets · 2× a day: morning and night, every 2 days');

// Weekly on Monday and Thursday (7 Dec 2026 is a Monday)
const wk = { id: 'm3', name: 'Y', dose: '', times: ['evening'], freq: { type: 'weekly', days: [4, 1] }, start: '2026-12-01', end: null };
assert.equal(isDueOn(wk, '2026-12-07'), true);
assert.equal(isDueOn(wk, '2026-12-08'), false);
assert.equal(isDueOn(wk, '2026-12-10'), true);
assert.equal(scheduleText(wk), 'evening, Mon and Thu');

// Doses on a day, in time order, across medications
assert.deepEqual(dosesOn([doxy, alt, wk], '2026-12-07').map((d) => `${d.med.id}:${d.time}`), ['m1:morning', 'm2:morning', 'm3:evening', 'm2:night']);
assert.deepEqual(dosesOn([doxy, alt, wk], '2026-12-10').map((d) => `${d.med.id}:${d.time}`), ['m1:morning', 'm3:evening']);

// Taken log
let log = {};
log = toggleTaken(log, '2026-12-04', 'm1', 'morning');
assert.equal(isTaken(log, '2026-12-04', 'm1', 'morning'), true);
assert.equal(isTaken(log, '2026-12-05', 'm1', 'morning'), false);
log = toggleTaken(log, '2026-12-04', 'm1', 'morning');
assert.deepEqual(log, {}, 'unticking leaves nothing behind');
assert.equal(addDays('2026-12-31', 1), '2027-01-01');
console.log('medications: all assertions passed');
