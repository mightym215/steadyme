import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCalendar, writeCalendar } from '../src/ics.js';
import { on, now, student } from './helpers.js';
import { happensOn, howOften } from '../src/model.js';
import { addDays } from '../src/time.js';
import { makePlan } from '../src/planner.js';

const wrap = (...events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.map((e) => `BEGIN:VEVENT\r\n${e.join('\r\n')}\r\nEND:VEVENT`).join('\r\n')}\r\nEND:VCALENDAR\r\n`;
const read = (...events) => readCalendar(wrap(...events), { today: on(0), zone: 'America/New_York' });

test('Canvas assignments become work with a due time and a short course name', () => {
  const { tasks } = read(['UID:event-assignment-991', 'DTSTART:20261009T035900Z', 'DTEND:20261009T035900Z', 'SUMMARY:Homework 4: Pumping\\, lem', ' ma [FA26: CMPSC 464 Sec 001: Theory of Comp]']);
  assert.equal(tasks.length, 1);
  assert.deepEqual([tasks[0].title, tasks[0].course, tasks[0].kind], ['Homework 4: Pumping, lemma', 'CMPSC 464', 'problems']);
  assert.deepEqual(tasks[0].due, { date: on(3), minute: 1439 }, '3:59am UTC is 11:59pm the night before');
});

test('Canvas work with only a date is due that night', () => {
  const { tasks } = read(['UID:event-assignment-5', 'DTSTART;VALUE=DATE:20261010', 'SUMMARY:Essay draft [HIST 21]']);
  assert.deepEqual(tasks[0].due, { date: on(5), minute: 1439 });
});

test('weekly classes, with skipped dates and one that moved', () => {
  const { events } = read(
    ['UID:c1', 'DTSTART;TZID=America/New_York:20260831T101000', 'DTEND;TZID=America/New_York:20260831T110000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE,FR;UNTIL=20261212T000000Z', 'EXDATE;TZID=America/New_York:20261007T101000', 'SUMMARY:Lecture'],
    ['UID:c1', 'RECURRENCE-ID;TZID=America/New_York:20261009T101000', 'DTSTART;TZID=America/New_York:20261009T140000', 'DTEND;TZID=America/New_York:20261009T150000', 'SUMMARY:Lecture (moved)'],
  );
  const series = events.find((e) => e.repeat);
  assert.deepEqual([series.start, series.end, series.repeat.days], [610, 660, [1, 3, 5]]);
  assert.deepEqual(series.except, [on(2), on(4)]);
  assert.deepEqual([events[1].date, events[1].start], [on(4), 840]);
});

test('other time zones and daylight saving', () => {
  const { events } = read(['UID:z', 'DTSTART;TZID=America/Los_Angeles:20261006T090000', 'DURATION:PT1H30M', 'SUMMARY:Call']);
  assert.deepEqual([events[0].start, events[0].end], [720, 810]);
  const winter = read(['UID:w', 'DTSTART:20261201T170000Z', 'DTEND:20261201T180000Z', 'SUMMARY:Call']).events[0];
  assert.equal(winter.start, 720);
});

test('a set number of repeats turns into an end date', () => {
  const { events } = read(['UID:n', 'DTSTART:20261005T200000Z', 'DTEND:20261005T210000Z', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=3', 'SUMMARY:Workshop']);
  assert.equal(events[0].repeat.until, on(7));
});

test('leaves out what would not fill study time', () => {
  const { tasks, events, skipped } = read(
    ['UID:a', 'DTSTART;VALUE=DATE:20261012', 'DTEND;VALUE=DATE:20261014', 'SUMMARY:Fall break'],
    ['UID:b', 'DTSTART:20250101T100000Z', 'DTEND:20250101T110000Z', 'SUMMARY:Old'],
    ['UID:c', 'DTSTART:20261006T100000Z', 'DTEND:20261006T110000Z', 'STATUS:CANCELLED', 'SUMMARY:Gone'],
    ['UID:d', 'DTSTART:20261006T100000Z', 'DTEND:20261006T110000Z', 'BEGIN:VALARM', 'SUMMARY:Alarm', 'TRIGGER:-PT15M', 'END:VALARM', 'SUMMARY:Real'],
  );
  assert.equal(tasks.length, 0);
  assert.deepEqual(events.map((e) => e.title), ['Real']);
  assert.equal(skipped, 2);
});

test('says so when the file is something else', () => {
  assert.throws(() => readCalendar('<html>', { today: on(0) }), /calendar file/);
});

test('an exported plan reads back as the same sessions', () => {
  const state = student();
  state.plan = makePlan(state, now, { tries: 2000 }).sessions;
  const { events } = readCalendar(writeCalendar(state, now), { today: on(0), zone: 'America/New_York' });
  assert.deepEqual(events.map((e) => [e.date, e.start, e.end]), state.plan.map((s) => [s.date, s.start, s.end]));
});

test('monthly events land on the right days', () => {
  const days = (start, rule, n = 6) => {
    const [event] = read([`UID:m${rule}`, `DTSTART;TZID=America/New_York:${start}T180000`, `DTEND;TZID=America/New_York:${start}T190000`, `RRULE:${rule}`, 'SUMMARY:Chapter meeting']).events;
    const out = [];
    for (let i = 0, d = event.date; i < 1500 && out.length < n; i++, d = addDays(d, 1)) if (happensOn(event, d)) out.push(d);
    return [howOften(event.repeat), ...out];
  };
  assert.deepEqual(days('20261013', 'FREQ=MONTHLY;BYDAY=2TU', 4), ['monthly on the second Tue', '2026-10-13', '2026-11-10', '2026-12-08', '2027-01-12']);
  assert.deepEqual(days('20261030', 'FREQ=MONTHLY;BYDAY=FR;BYSETPOS=-1', 3), ['monthly on the last Fri', '2026-10-30', '2026-11-27', '2026-12-25']);
  assert.deepEqual(days('20261031', 'FREQ=MONTHLY', 4), ['monthly on the 31st', '2026-10-31', '2026-12-31', '2027-01-31', '2027-03-31'], 'months without a 31st are skipped');
  assert.deepEqual(days('20261015', 'FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=15;COUNT=3'), ['every other month on the 15th', '2026-10-15', '2026-12-15', '2027-02-15']);
  assert.deepEqual(days('20261031', 'FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=20270301T045959Z'), ['monthly on the last day', '2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28']);
});

test('a repeat it cannot follow is taken once, not guessed', () => {
  const { events } = read(['UID:y', 'DTSTART;TZID=America/New_York:20261020T180000', 'DTEND;TZID=America/New_York:20261020T190000', 'RRULE:FREQ=YEARLY', 'SUMMARY:Banquet']);
  assert.equal(events[0].repeat, undefined);
});
