import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SLOT, layout, makePlan, shortBy, waysOut, whatFits } from '../src/planner.js';
import { apply, busyOn, leftOn } from '../src/model.js';
import { breathing, compare, firstThings } from '../src/explain.js';
import { daysBetween, weekday } from '../src/time.js';
import { anyone, now, on, random, restful, student, task } from './helpers.js';

const planned = (state, at = now, options = {}) => {
  const result = makePlan(state, at, options);
  return { ...result, state: { ...state, plan: result.sessions } };
};

/** Everything a plan promises, checked from the outside. */
function check(state, plan, short, at = now) {
  const perDay = {};
  const got = {};
  const taken = new Set();
  for (const s of plan.filter((x) => !x.did)) {
    const t = state.tasks.find((x) => x.id === s.taskId);
    assert.ok(s.date > at.date || s.start >= at.minute, 'nothing planned in the past');
    assert.ok(s.date < t.due.date || (s.date === t.due.date && s.end <= t.due.minute + 1), `${t.title} is planned before it is due`);
    for (const b of busyOn(state.events, s.date)) assert.ok(s.end <= b.start || s.start >= b.end, `clear of ${b.event.title}`);
    const { wake, sleep, off = [] } = state.settings;
    const night = s.end <= sleep - 1440 ? 6 : 0; // 1am belongs to the night before
    assert.ok(!off.includes((weekday(s.date) + night) % 7), 'days off stay off');
    assert.ok((s.start >= wake && s.end <= sleep) || s.end <= sleep - 1440, 'inside waking hours');
    for (let m = s.start; m < s.end; m += SLOT) {
      const key = `${s.date} ${m}`;
      assert.ok(!taken.has(key), 'one thing at a time');
      taken.add(key);
    }
    perDay[s.date] = (perDay[s.date] ?? 0) + s.end - s.start;
    got[s.taskId] = (got[s.taskId] ?? 0) + s.end - s.start;
  }
  for (const minutes of Object.values(perDay)) assert.ok(minutes <= state.settings.most, 'inside the daily limit');
  for (const t of state.tasks.filter((x) => !x.finished)) {
    const missing = short.find((x) => x.taskId === t.id)?.minutes ?? 0;
    assert.equal((got[t.id] ?? 0) + missing, leftOn(state, t), `${t.title} is fully planned or reported short`);
  }
}

test('300 random students: every plan keeps every promise', () => {
  for (let seed = 0; seed < 300; seed++) {
    const { state, short } = planned(anyone(seed), now, { tries: 4000 });
    check(state, state.plan, short);
  }
});

test('300 random students with days off: the same promises, and the days stay free', () => {
  let short = 0;
  for (let seed = 0; seed < 300; seed++) {
    const p = planned(restful(seed), now, { tries: 4000 });
    check(p.state, p.state.plan, p.short);
    if (p.short.length) short++;
  }
  assert.ok(short > 10, 'including weeks where taking the day off means something does not fit');
});

test('offers a day off back only when that would help', () => {
  let offered = 0;
  for (let seed = 0; seed < 100; seed++) {
    const state = restful(seed);
    state.settings.most = 120;
    for (const way of waysOut(state, now, apply).filter((w) => w.label.kind === 'work')) {
      offered++;
      const after = apply(state, way.change);
      assert.ok(!after.settings.off.includes(way.label.day));
      assert.ok(shortBy(after, now) < shortBy(state, now));
    }
  }
  assert.ok(offered > 10);
});

test('300 random students: still true after the week changes', () => {
  for (let seed = 0; seed < 300; seed++) {
    const r = random(seed + 5);
    const first = planned(anyone(seed), now, { tries: 4000 }).state;
    const later = { date: on(Math.floor(r() * 3)), minute: 540 + Math.floor(r() * 20) * 30 };
    const changed = apply(first, { type: 'add-event', event: { id: 'x', title: 'Shift', date: on(3), start: 900 + Math.floor(r() * 8) * 30, end: 1380 } });
    changed.tasks = changed.tasks.filter((t) => t.due.date > later.date);
    const { state, short } = planned(changed, later, { tries: 4000 });
    check(state, state.plan.filter((s) => s.date > later.date || (s.date === later.date && s.start >= later.minute)), short, later);
  }
});

/** The most important work that can be done on time, found by trying everything. */
function bruteForce(grid) {
  const slots = [];
  for (let s = 0; s < grid.total; s++) if (grid.free[s]) slots.push(s);
  const memo = new Map();
  const go = (i, left, used) => {
    if (i === slots.length) return 0;
    const day = Math.floor(slots[i] / 48);
    const key = `${i}|${left}|${used[day] ?? 0}`;
    if (memo.has(key)) return memo.get(key);
    let best = go(i + 1, left, used);
    if ((used[day] ?? 0) < grid.room[day]) {
      grid.tasks.forEach((t, k) => {
        if (!left[k] || slots[i] >= t.due) return;
        const l = [...left];
        l[k]--;
        best = Math.max(best, 100 + t.weight + go(i + 1, l, { ...used, [day]: (used[day] ?? 0) + 1 }));
      });
    }
    memo.set(key, best);
    return best;
  };
  return go(0, grid.tasks.map((t) => t.need), {});
}

test('what fits is the true maximum, against brute force', () => {
  let tight = 0;
  for (let seed = 0; seed < 150; seed++) {
    const r = random(seed * 31 + 7);
    const state = student();
    state.settings = { ...state.settings, wake: 1080, sleep: 1080 + 30 * (3 + Math.floor(r() * 3)), most: 60 + 30 * Math.floor(r() * 3) };
    state.events = [{ id: 'b', title: 'Busy', date: on(1), start: 1080, end: 1110 + 30 * Math.floor(r() * 2) }];
    state.tasks = [1, 2, 3].map((i) => task(`t${i}`, `T${i}`, 'other', 30 + 30 * Math.floor(r() * 5), Math.floor(r() * 4), { weight: 1 + Math.floor(r() * 3), due: { date: on(Math.floor(r() * 4)), minute: r() < 0.5 ? 1140 : 1439 } }));
    const grid = layout(state, now);
    grid.days = Math.min(grid.days, 5);
    const fits = whatFits(grid);
    const ours = grid.tasks.reduce((sum, t) => sum + fits.get(t.id) * (100 + t.weight), 0);
    assert.equal(ours, bruteForce(grid), `seed ${seed}`);
    if (grid.tasks.some((t) => fits.get(t.id) < t.need)) tight++;
  }
  assert.ok(tight > 30, 'and the test includes plenty of weeks that do not fit');
});

test('a new shift only moves what it has to', () => {
  const { state } = planned(student());
  const busy = apply(state, { type: 'add-event', event: { id: 'x', title: 'Shift', date: on(2), start: 1020, end: 1320 } });
  const hit = state.plan.filter((s) => s.date === on(2) && s.end > 1020 && s.start < 1320).length;
  const next = planned(busy).state;
  const diff = compare(state, next, now);
  assert.ok(diff.moved.length + diff.removed.length <= hit + 2, `${diff.moved.length} moved, ${hit} were in the way`);
  for (const m of diff.moved.filter((x) => x.from.date === on(2) && x.from.start >= 1020)) assert.match(m.why, /Shift|longer|shorter/);
});

test('planning again with nothing changed changes nothing', () => {
  for (let seed = 0; seed < 25; seed++) {
    const { state } = planned(anyone(seed), now);
    const again = planned(state, now, { seed: 99 }).state;
    const diff = compare(state, again, now);
    assert.equal(diff.moved.length + diff.added.length + diff.removed.length, 0, `seed ${seed}`);
  }
});

test('the same week always gives the same plan', () => {
  assert.deepEqual(makePlan(anyone(4), now).sessions, makePlan(anyone(4), now).sessions);
});

test('locked sessions stay exactly where they are', () => {
  const { state } = planned(student());
  const pick = state.plan.find((s) => s.taskId === 'mid');
  state.plan = state.plan.map((s) => (s === pick ? { ...s, pinned: true } : s));
  const next = planned(apply(state, { type: 'more-work', id: 'paper', minutes: 240 })).state;
  assert.ok(next.plan.some((s) => s.pinned && s.taskId === 'mid' && s.date === pick.date && s.start === pick.start && s.end === pick.end));
});

test('a week that cannot fit says exactly how short it is', () => {
  const state = student();
  state.settings.most = 60;
  state.tasks = [task('a', 'A', 'other', 300, 2)];
  // Three days at an hour each leaves two hours undone.
  const { short } = makePlan(state, now);
  assert.deepEqual(short, [{ taskId: 'a', minutes: 120 }]);
});

test('when it cannot all fit, what matters most gets the time', () => {
  const state = student();
  state.settings.most = 60;
  state.tasks = [task('small', 'Small', 'other', 180, 2, { weight: 1 }), task('big', 'Big', 'exam', 180, 2, { weight: 3 })];
  assert.deepEqual(makePlan(state, now).short, [{ taskId: 'small', minutes: 180 }]);
});

test('every way out it offers really helps', () => {
  let offered = 0;
  for (let seed = 0; seed < 200; seed++) {
    const state = anyone(seed);
    state.settings.most = 120;
    const gap = shortBy(state, now);
    for (const way of waysOut(state, now, apply)) {
      offered++;
      const after = apply(state, way.change);
      assert.equal(shortBy(after, now), way.still);
      assert.ok(way.still < gap);
    }
  }
  assert.ok(offered > 100);
});

test('hard work lands in high focus hours when there is a choice', () => {
  const state = student();
  state.events = [];
  state.settings.energy = [0.2, 0.2, 0.2, 1, 0.2, 0.2]; // sharp from 3 to 6pm
  state.tasks = [task('x', 'Exam', 'exam', 360, 9)];
  const { sessions } = makePlan(state, now);
  const sharp = sessions.reduce((n, s) => n + Math.max(0, Math.min(s.end, 1080) - Math.max(s.start, 900)), 0);
  assert.ok(sharp >= 300, `${sharp} of 360 minutes`);
});

test('past due work is planned soon instead of forgotten', () => {
  const state = student();
  state.tasks = [task('old', 'Old', 'other', 60, -2)];
  const { sessions, short } = makePlan(state, now);
  assert.equal(short.length, 0);
  assert.ok(daysBetween(now.date, sessions[0].date) <= 2);
});

test('what comes first is what has the least room, not just the closest date', () => {
  const state = student();
  state.settings.most = 240;
  state.events = [];
  state.tasks = [task('quick', 'Quick post', 'post', 30, 2), task('huge', 'Huge project', 'project', 1140, 4)];
  const [first] = firstThings(state, now);
  assert.equal(first.task.id, 'huge');
  assert.equal(breathing(state, now).get('huge'), 5 * 240 - 1140 - 30);
});

test('staying up past midnight counts as the same night', () => {
  const state = student();
  state.settings = { ...state.settings, wake: 1320, sleep: 1500, most: 180 };
  state.events = [];
  state.tasks = [task('t', 'T', 'other', 180, 1, { due: { date: on(1), minute: 120 } })];
  const { sessions, short } = makePlan(state, now);
  assert.equal(short.length, 0);
  assert.ok(sessions.some((s) => s.date === on(1) && s.end <= 60));
});

test('an empty week is fine', () => {
  const state = student();
  state.tasks = [];
  assert.deepEqual(makePlan(state, now).sessions, []);
});
