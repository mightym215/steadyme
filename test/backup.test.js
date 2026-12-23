import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBackup } from '../src/backup.js';
import { makePlan } from '../src/planner.js';
import { apply } from '../src/model.js';
import { anyone, now, random, restful, student } from './helpers.js';

test('200 random weeks come back exactly as they were saved', () => {
  for (let seed = 1; seed <= 200; seed++) {
    let state = seed % 2 ? anyone(seed) : restful(seed);
    state.settings.energy = state.settings.energy.map((e) => Math.min(1, e));
    state.events.push({ id: 'm', title: 'Chapter meeting', date: now.date, start: 1080, end: 1140, repeat: { month: seed % 4 ? { nth: -1, weekday: seed % 7 } : { day: 1 + (seed % 31) }, every: 2 } });
    state.plan = makePlan(state, now, { tries: 500 }).sessions;
    if (state.plan.length > 1) Object.assign(state.plan[0], { did: true }) && Object.assign(state.plan[1], { pinned: true });
    state = apply(state, { type: 'finish-task', id: state.tasks[0].id, took: 90 });
    const back = readBackup(JSON.stringify(state));
    assert.deepEqual(back.state, state);
    assert.equal(back.lost, 0);
  }
});

test('says so when it is some other file', () => {
  for (const file of ['', 'BEGIN:VCALENDAR', '{"v":1', '[]', 'null', '{"v":2,"tasks":[],"events":[]}', '{"v":1}']) {
    assert.throws(() => readBackup(file), /steadyme-backup\.json/, file);
  }
});

test('keeps what it can from a damaged file and counts what it lost', () => {
  const state = student();
  state.tasks[0].due.date = '2026-13-45';
  state.events[0].repeat = { days: ['mon'] };
  state.tasks[1].kind = 'constructor';
  const { state: back, lost } = readBackup(JSON.stringify(state));
  assert.equal(lost, 2);
  assert.equal(back.tasks.length, state.tasks.length - 1);
  assert.equal(back.tasks[0].kind, 'other');
});

test('whatever is in the file, the planner can still plan it', () => {
  const junk = [null, -1, 1e12, 0.5, '', 'x', [], {}, true, '2026-10-07', '<img src=x>'];
  const r = random(7);
  const spoil = (v) => {
    if (r() < 0.12) return junk[Math.floor(r() * junk.length)];
    if (Array.isArray(v)) return v.map(spoil);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, spoil(x)]));
    return v;
  };
  for (let i = 0; i < 300; i++) {
    const state = student();
    state.plan = makePlan(state, now, { tries: 100 }).sessions;
    const bad = { ...spoil(state), v: 1 };
    if (!Array.isArray(bad.tasks) || !Array.isArray(bad.events)) continue;
    makePlan(readBackup(JSON.stringify(bad)).state, now, { tries: 100 });
  }
});
