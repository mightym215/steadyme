import { test } from 'node:test';
import assert from 'node:assert/strict';
import { understand } from '../src/language.js';
import { now, on, student } from './helpers.js';

const say = (text, state = student()) => understand(text, state, now);

const EVENTS = [
  ['I picked up a shift Thursday 5 to 9', 'Shift', on(3), 1020, 1260],
  ['meeting tomorrow 3 to 4:30pm', 'Meeting', on(1), 900, 990],
  ['dentist wed at 2', 'Dentist', on(2), 840, 900],
  ['dinner with Maya Friday at 7', 'Dinner with Maya', on(4), 1140, 1200],
  ['interview with Salesforce Tuesday 1:30-2:15', 'Interview with Salesforce', on(1), 810, 855],
  ['flight at noon on the 7th for 3 hours', 'Flight', on(2), 720, 900],
  ['concert saturday night', 'Concert', on(5), 1140, 1380],
  ['roommates birthday saturday 9pm to 1am', 'Roommates birthday', on(5), 1260, 1500],
  ['shift thursday until 9', 'Shift', on(3), 1020, 1260],
  ['study group next monday 10 to 2', 'Study group', on(7), 600, 840],
  ['busy tonight', 'Busy', on(0), 1140, 1380],
  ['Club meeting 10/8 at 6:30 for an hour', 'Club meeting', on(3), 1110, 1170],
  ['practice wed 6-8:30pm', 'Practice', on(2), 1080, 1230],
];
for (const [text, title, date, start, end] of EVENTS) {
  test(`plans: ${text}`, () => {
    const { change } = say(text);
    assert.equal(change?.type, 'add-event');
    const { event } = change;
    assert.deepEqual([event.title, event.date, event.start, event.end], [title, date, start, end]);
  });
}

test('plans on several days', () => {
  const { change } = say('working tuesday and thursday 10-2');
  assert.deepEqual(change.changes.map((c) => [c.event.title, c.event.date, c.event.start, c.event.end]), [['Work', on(1), 600, 840], ['Work', on(3), 600, 840]]);
  assert.deepEqual(say('conference wed through fri 9 to 5').change.changes.map((c) => c.event.date), [on(2), on(3), on(4)]);
});

test('plans that repeat', () => {
  assert.deepEqual(say('work every monday 9 to 5').change.event.repeat, { days: [1] });
});

test('days that are gone', () => {
  assert.equal(say("I'm sick tomorrow").change.event.date, on(1));
  assert.equal(say("I'm sick").change.event.date, on(0));
  assert.deepEqual(say("I'm away this weekend").change.changes.map((c) => c.event.date), [on(5), on(6)]);
  assert.equal(say("I can't study Friday").change.event.end, 1440);
});

test('days off every week', () => {
  for (const text of ['no studying on Sundays', 'keep sundays free', 'I take Sundays off', "I don't study on Sundays", 'every Sunday is a rest day']) {
    assert.deepEqual(say(text).change, { type: 'settings', with: { off: [0] } }, text);
  }
  const state = student();
  state.settings = { ...state.settings, off: [0] };
  assert.deepEqual(say('saturdays off', state).change.with.off, [0, 6]);
  assert.match(say('no studying every monday through saturday', state).unclear, /at least one/);
  assert.deepEqual(say("I'm away every Friday").change.event.repeat, { days: [5] }, 'not only this Friday');
  assert.equal(say('day off Friday').change.event.date, on(4), 'one day is still just one day');
});

test('cancelling', () => {
  assert.deepEqual(say('cancel gym Tuesday').change, { type: 'drop-event', id: 'gym', date: on(1) });
  assert.deepEqual(say('skip gym').change, { type: 'drop-event', id: 'gym', date: on(1) });
  assert.deepEqual(say('no gym this week').change.changes.map((c) => c.date), [on(1), on(3)]);
  assert.deepEqual(say('bio class is cancelled Wednesday').change, { type: 'drop-event', id: 'bio', date: on(2) });
  assert.equal(say('team meeting got cancelled').change.id, 'meet');
  assert.match(say('cancel gym Friday').unclear, /Gym isn't on Friday/);
});

test('moving', () => {
  const { change } = say('team meeting is now at 5 tomorrow');
  assert.deepEqual([change.type, change.from, change.to, change.start, change.end], ['move-event', on(1), on(1), 1020, 1080]);
});

test('more and less work', () => {
  assert.deepEqual(say('paper needs 3 more hours').change, { type: 'more-work', id: 'paper', minutes: 180 });
  assert.deepEqual(say('the lab only needs 1 hour less').change, { type: 'more-work', id: 'lab', minutes: -60 });
  assert.equal(say('paper needs an hour and a half more').change.minutes, 90);
});

test('due dates', () => {
  assert.deepEqual(say('bio lab is due Friday now').change, { type: 'edit-task', id: 'lab', with: { due: { date: on(4), minute: 1439 } } });
  assert.equal(say('the paper got pushed to Monday').change.with.due.date, on(7), 'the next Monday, not today');
  assert.deepEqual(say('the midterm got moved to next tuesday').change.with.due, { date: on(8), minute: 600 });
});

test('new work', () => {
  const { task } = say('Chem exam on the 14th at 10am, need 8 hours to study').change;
  assert.deepEqual([task.title, task.kind, task.minutes, task.due], ['Chem exam', 'exam', 480, { date: on(9), minute: 600 }]);
  const hw = say('ECON 102 HW due Jan 3').change.task;
  assert.deepEqual([hw.title, hw.kind, hw.due.date], ['ECON 102 HW', 'problems', '2027-01-03']);
  assert.equal(say('essay for English due sunday 5 hours').change.task.minutes, 300);
});

test('finishing', () => {
  assert.deepEqual(say('finished problem set 7').change, { type: 'finish-task', id: 'pset' });
  assert.deepEqual(say('submitted the lab report took 3 hours').change, { type: 'finish-task', id: 'lab', took: 180 });
});

test('asks when it could be two things', () => {
  const { ask, options } = say('math needs another hour');
  assert.equal(ask, 'Which one?');
  assert.deepEqual(options.map((o) => o.change.id).sort(), ['mid', 'pset']);
  assert.deepEqual(say('history paper is gonna take longer').options.map((o) => o.change.minutes), [60, 120, 180]);
});

test('says so when it does not understand, and never throws', () => {
  for (const text of ['', 'blah', 'I have a thing Friday', '???', 'a', '9', '5 to', 'due', 'cancel', 'more', '99:99 to 88', 'every', '<b>hi</b>', '13/45 at 7', 'x'.repeat(5000)]) {
    const r = say(text);
    assert.ok(r.unclear || r.change || r.ask, text);
  }
  assert.match(say('I have a thing Friday').unclear, /What time/);
});
