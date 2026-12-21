import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apply, busyOn, guessKind, happensOn, leftOn, paceOf } from '../src/model.js';
import { clock, dayLabel, long, span } from '../src/time.js';
import { on, student } from './helpers.js';

test('guesses the kind of work from its name', () => {
  const cases = { 'Lab 4 report': 'lab', 'Midterm 2': 'exam', 'Final paper': 'essay', 'Quiz 3': 'quiz', 'Homework 5': 'problems', HW6: 'problems', 'Reading: chapter 9': 'reading', 'Week 4 discussion': 'post', 'Final project proposal': 'project', 'Bring snacks': 'other' };
  for (const [title, kind] of Object.entries(cases)) assert.equal(guessKind(title), kind, title);
});

test('repeats, exceptions and every other week', () => {
  const e = { date: on(0), start: 600, end: 660, repeat: { days: [1, 3], every: 2, until: on(20) }, except: [on(2)] };
  assert.deepEqual([0, 1, 2, 7, 9, 14, 16, 28].map((n) => happensOn(e, on(n) > '2026-10-31' ? '2026-11-02' : on(n))), [true, false, false, false, false, true, true, false]);
});

test('an event past midnight is busy on both days', () => {
  const e = { id: 'p', title: 'Party', date: on(5), start: 1260, end: 1500 };
  assert.deepEqual(busyOn([e], on(5)).map((b) => [b.start, b.end]), [[1260, 1440]]);
  assert.deepEqual(busyOn([e], on(6)).map((b) => [b.start, b.end]), [[0, 60]]);
});

test('cancelling one date leaves the rest', () => {
  const next = apply(student(), { type: 'drop-event', id: 'gym', date: on(1) });
  const gym = next.events.find((e) => e.id === 'gym');
  assert.equal(happensOn(gym, on(1)), false);
  assert.equal(happensOn(gym, on(3)), true);
});

test('it learns how long your work really takes', () => {
  let state = student();
  const before = leftOn(state, state.tasks.find((t) => t.id === 'paper'));
  state.tasks.push({ ...state.tasks[1], id: 'old', title: 'Old essay' });
  state = apply(state, { type: 'finish-task', id: 'old', took: 600 });
  assert.ok(paceOf(state.pace, 'essay') > 1.4 && paceOf(state.pace, 'essay') < 2, 'one slow essay moves the guess, but not all the way');
  assert.ok(leftOn(state, state.tasks.find((t) => t.id === 'paper')) > before);
  assert.equal(paceOf(state.pace, 'lab'), 1, 'and only for that kind of work');
});

test('"3 more hours" means 3 real hours, whatever pace was learned', () => {
  const state = student();
  state.pace = { essay: { took: 600, guessed: 300 } };
  const paper = (s) => s.tasks.find((t) => t.id === 'paper');
  const before = leftOn(state, paper(state));
  const after = apply(state, { type: 'more-work', id: 'paper', minutes: 180 });
  assert.ok(Math.abs(leftOn(after, paper(after)) - before - 180) <= 30);
});

test('changes never touch the old state, so undo works', () => {
  const state = student();
  const copy = structuredClone(state);
  apply(state, { type: 'all', changes: [{ type: 'drop-task', id: 'lab' }, { type: 'more-work', id: 'paper', minutes: 60 }, { type: 'drop-event', id: 'gym', date: on(1) }] });
  assert.deepEqual(state, copy);
});

test('times read the way people say them', () => {
  assert.equal(clock(0), 'midnight');
  assert.equal(clock(810), '1:30pm');
  assert.equal(span(1020, 1260), '5 to 9pm');
  assert.equal(span(660, 780), '11am to 1pm');
  assert.equal(long(90), '1h 30m');
  assert.equal(dayLabel(on(1), on(0)), 'Tomorrow');
  assert.equal(dayLabel(on(9), on(0)), 'Wed, Oct 14');
});
