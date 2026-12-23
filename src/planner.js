// Turns deadlines and busy time into study sessions.
//
// It works in half hours and in three steps:
//
//   1. Decide what fits. Counting the open half hours before each deadline gives
//      an exact answer, so "you're 90 minutes short" is arithmetic, not a guess.
//   2. Build a plan that hits every deadline that can be hit, earliest due first.
//   3. Improve it by trading half hours around: hard work when you're sharp, no
//      crammed days, no last minute finishes, and as little moved as possible.
//
// Step 3 can only make trades that keep every deadline, so what step 1 promised
// is still true at the end.

import { DAY, addDays, daysBetween, weekday } from './time.js';
import { KINDS, busyOn, energyAt, leftOn } from './model.js';

export const SLOT = 30;
const PER_DAY = DAY / SLOT;

// What a plan gets charged for. Bigger means it tries harder to avoid it.
export const COSTS = {
  tired: 2.2, // hard work in a low focus hour
  rushed: 2.5, // finishing in the last day before it's due
  later: 0.03, // each day of putting something off
  heavy: 0.055, // days that carry much more than others
  start: 1.1, // each separate session
  sliver: 1.6, // a session of only half an hour
  marathon: 1.3, // each half hour past two hours without a break
  moved: 4, // each half hour that isn't where the last plan had it
};

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lay the week out as half hours and count what each task still needs. */
export function layout(state, now) {
  const { settings } = state;
  const first = now.date;
  const nowSlot = Math.ceil(now.minute / SLOT);
  const open = state.tasks.filter((t) => !t.finished);
  const furthest = Math.max(7, ...open.map((t) => daysBetween(first, t.due.date) + 1));
  const days = Math.min(70, furthest);
  const total = days * PER_DAY;

  const off = new Set(settings.off ?? []);
  const free = new Uint8Array(total);
  const room = new Int32Array(days);
  for (let d = 0; d < days; d++) {
    const date = addDays(first, d);
    const base = d * PER_DAY;
    // Someone who sleeps at 2am still has those hours: they belong to the next date.
    for (let s = 0; s < PER_DAY; s++) {
      const at = s * SLOT;
      const awake = settings.sleep > DAY
        ? (at >= settings.wake || at + SLOT <= settings.sleep - DAY)
        : (at >= settings.wake && at + SLOT <= settings.sleep);
      // 1am on Sunday is still Saturday night, so it follows Saturday's rule.
      const lateNight = at + SLOT <= settings.sleep - DAY;
      if (awake && !off.has((weekday(date) + (lateNight ? 6 : 0)) % 7) && base + s >= nowSlot) free[base + s] = 1;
    }
    for (const { start, end } of busyOn(state.events, date)) {
      for (let s = Math.floor(start / SLOT); s < Math.ceil(end / SLOT) && s < PER_DAY; s++) free[base + s] = 0;
    }
    room[d] = Math.floor(settings.most / SLOT);
  }

  const slotOf = (date, minute) => daysBetween(first, date) * PER_DAY + Math.floor(minute / SLOT);
  const tasks = open.map((task) => {
    let due = slotOf(task.due.date, task.due.minute);
    const late = due <= nowSlot;
    if (late) due = Math.min(total, nowSlot + 2 * PER_DAY);
    return { task, id: task.id, due: Math.min(due, total), late, need: Math.ceil(leftOn(state, task) / SLOT), focus: KINDS[task.kind].focus, weight: task.weight ?? 2 };
  });
  tasks.sort((a, b) => a.due - b.due || b.weight - a.weight || (a.id < b.id ? -1 : 1));

  // Time already worked today counts toward today's limit.
  const locked = [];
  for (const s of state.plan) {
    const at = slotOf(s.date, s.start);
    const n = (s.end - s.start) / SLOT;
    if (s.did && s.date === first) room[0] = Math.max(0, room[0] - n);
    if (!s.pinned || s.did || at < nowSlot || at + n > total) continue;
    const k = tasks.findIndex((t) => t.id === s.taskId);
    if (k < 0 || at + n > tasks[k].due || tasks[k].need < 1) continue;
    let fits = true;
    for (let i = at; i < at + n; i++) if (!free[i]) fits = false;
    if (!fits) continue;
    const use = Math.min(n, tasks[k].need);
    for (let i = at; i < at + use; i++) free[i] = 0;
    tasks[k].need -= use;
    const d = Math.floor(at / PER_DAY);
    room[d] = Math.max(0, room[d] - use);
    locked.push({ taskId: s.taskId, at, n: use });
  }
  return { first, days, total, nowSlot, free, room, tasks, locked, slotOf };
}

/** How many half hours can be worked by a given moment, with daily limits counted. */
function supply(grid) {
  const upTo = new Int32Array(grid.total + 1);
  for (let d = 0, sum = 0; d < grid.days; d++) {
    let used = 0;
    for (let s = d * PER_DAY; s < (d + 1) * PER_DAY; s++) {
      if (grid.free[s] && used < grid.room[d]) {
        used++;
        sum++;
      }
      upTo[s + 1] = sum;
    }
  }
  return upTo;
}

/**
 * The most work that can be done on time. Tasks marked as mattering more get their
 * time first, and no other choice could fit more of them in.
 */
export function whatFits(grid) {
  const upTo = supply(grid);
  const { tasks } = grid;
  const fits = new Map(tasks.map((t) => [t.id, 0]));
  const byWeight = [...tasks].sort((a, b) => b.weight - a.weight || a.due - b.due);
  for (const t of byWeight) {
    let most = t.need;
    for (const other of tasks) {
      if (other.due < t.due) continue;
      let promised = 0;
      for (const x of tasks) if (x.due <= other.due) promised += fits.get(x.id);
      most = Math.min(most, upTo[other.due] - promised);
    }
    fits.set(t.id, Math.max(0, most));
  }
  return fits;
}

/** Earliest due first, in the earliest open time. */
function earliestFirst(grid, fits) {
  const plan = new Int16Array(grid.total).fill(-1);
  const left = grid.tasks.map((t) => fits.get(t.id));
  for (let d = 0; d < grid.days; d++) {
    let used = 0;
    for (let s = d * PER_DAY; s < (d + 1) * PER_DAY; s++) {
      if (!grid.free[s] || used >= grid.room[d]) continue;
      const k = left.findIndex((n, i) => n > 0 && s < grid.tasks[i].due);
      if (k < 0) continue;
      plan[s] = k;
      left[k]--;
      used++;
    }
  }
  return plan;
}

/** Keep everything from the last plan that still works, then place only what's left. */
function patch(grid, fits, before) {
  const plan = new Int16Array(grid.total).fill(-1);
  const left = grid.tasks.map((t) => fits.get(t.id));
  const used = new Int32Array(grid.days);
  const put = (s, k) => {
    plan[s] = k;
    left[k]--;
    used[Math.floor(s / PER_DAY)]++;
  };
  for (let s = 0; s < grid.total; s++) {
    const k = before[s];
    if (k >= 0 && grid.free[s] && s < grid.tasks[k].due && left[k] > 0 && used[Math.floor(s / PER_DAY)] < grid.room[Math.floor(s / PER_DAY)]) put(s, k);
  }
  for (let k = 0; k < left.length; k++) {
    for (let s = 0; left[k] > 0 && s < grid.tasks[k].due; s++) {
      if (grid.free[s] && plan[s] < 0 && used[Math.floor(s / PER_DAY)] < grid.room[Math.floor(s / PER_DAY)]) put(s, k);
    }
    if (left[k] > 0) return null; // something kept is in the way: start fresh instead
  }
  return plan;
}

/** The price of one day. A plan's price is the sum of its days. */
function priceOf(grid, settings, before) {
  const energy = new Float64Array(PER_DAY);
  for (let s = 0; s < PER_DAY; s++) energy[s] = energyAt(settings, s * SLOT < 360 ? 1430 : s * SLOT);
  const held = new Uint8Array(grid.total);
  for (const l of grid.locked) for (let i = l.at; i < l.at + l.n; i++) held[i] = 1;

  return (plan, d) => {
    const base = d * PER_DAY;
    let price = 0;
    let load = 0;
    let run = 0; // this session
    let sitting = 0; // work without a break, across sessions
    let last = -1;
    for (let i = 0; i <= PER_DAY; i++) {
      const s = base + i;
      const k = i < PER_DAY ? plan[s] : -1;
      if (k !== last) {
        if (last >= 0 && run === 1) price += COSTS.sliver;
        if (k >= 0) price += COSTS.start;
        run = 0;
        last = k;
      }
      if (k < 0) {
        sitting = i < PER_DAY && held[s] ? sitting + 1 : 0;
        continue;
      }
      run++;
      load++;
      if (++sitting > 4) price += COSTS.marathon;
      const t = grid.tasks[k];
      price += COSTS.tired * t.focus * (1 - energy[i]);
      const spare = (t.due - s - 1) / PER_DAY;
      if (spare < 1) price += COSTS.rushed * (1 - spare) * (0.5 + t.weight / 4);
      price += COSTS.later * d * t.weight;
      if (before && before[s] !== k) price += COSTS.moved;
    }
    return price + COSTS.heavy * load * load;
  };
}

/** Trade pieces of the week around, keeping trades that help and, early on, a few that don't. */
function improve(grid, start, price, rand, tries, heat) {
  const plan = start.slice();
  const each = new Float64Array(grid.days);
  let now = 0;
  for (let d = 0; d < grid.days; d++) now += each[d] = price(plan, d);
  let best = plan.slice();
  let bestPrice = now;
  const load = new Int32Array(grid.days);
  const work = [];
  for (let s = 0; s < grid.total; s++) if (plan[s] >= 0) load[Math.floor(s / PER_DAY)]++;
  const openSlots = [];
  const lastDue = grid.tasks.reduce((m, t) => Math.max(m, t.due), 0);
  for (let s = 0; s < lastDue; s++) if (grid.free[s]) openSlots.push(s);
  if (openSlots.length < 2) return { plan: best, price: bestPrice };

  for (let i = 0; i < tries; i++) {
    const temp = heat * (1 - i / tries) ** 2 + 0.01;
    const a = openSlots[Math.floor(rand() * openSlots.length)];
    if (plan[a] < 0) continue;
    // Half the time look nearby, since small shifts are often what's needed.
    const near = rand() < 0.4;
    const b = near ? a + Math.round((rand() - 0.5) * 10) : openSlots[Math.floor(rand() * openSlots.length)];
    const n = 1 + Math.floor(rand() * 4);
    if (b === a || b < 0) continue;
    if (Math.abs(a - b) < n) continue;
    const da = Math.floor(a / PER_DAY);
    const db = Math.floor(b / PER_DAY);
    if (a + n > (da + 1) * PER_DAY || b + n > (db + 1) * PER_DAY || b + n > grid.total) continue;

    let ok = true;
    let shift = 0; // half hours moving from day a to day b
    for (let j = 0; j < n && ok; j++) {
      const x = plan[a + j];
      const y = plan[b + j];
      if (!grid.free[a + j] || !grid.free[b + j]) ok = false;
      else if (x >= 0 && b + j >= grid.tasks[x].due) ok = false;
      else if (y >= 0 && a + j >= grid.tasks[y].due) ok = false;
      shift += (x >= 0) - (y >= 0);
    }
    if (!ok) continue;
    if (da !== db && (load[db] + shift > grid.room[db] || load[da] - shift > grid.room[da])) continue;

    const swap = () => {
      for (let j = 0; j < n; j++) [plan[a + j], plan[b + j]] = [plan[b + j], plan[a + j]];
    };
    swap();
    const pa = price(plan, da);
    const pb = da === db ? 0 : price(plan, db);
    const change = pa + pb - each[da] - (da === db ? 0 : each[db]);
    if (change <= 0 || rand() < Math.exp(-change / temp)) {
      each[da] = pa;
      if (da !== db) {
        each[db] = pb;
        load[da] -= shift;
        load[db] += shift;
      }
      now += change;
      if (now < bestPrice - 1e-9) {
        bestPrice = now;
        best = plan.slice();
      }
    } else swap();
  }
  return { plan: best, price: bestPrice };
}

function toSessions(grid, plan) {
  const out = grid.locked.map((l) => session(grid, l.taskId, l.at, l.n, true));
  for (let s = 0; s < grid.total; ) {
    const k = plan[s];
    if (k < 0) {
      s++;
      continue;
    }
    let e = s + 1;
    while (e < grid.total && plan[e] === k && e % PER_DAY) e++;
    out.push(session(grid, grid.tasks[k].id, s, e - s, false));
    s = e;
  }
  return out.sort((a, b) => (a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1));
}

const session = (grid, taskId, at, n, pinned) => {
  const start = (at % PER_DAY) * SLOT;
  return { taskId, date: addDays(grid.first, Math.floor(at / PER_DAY)), start, end: start + n * SLOT, ...(pinned && { pinned }) };
};

const isPast = (s, now) => s.date < now.date || (s.date === now.date && s.start < now.minute);

/**
 * Plan the work.
 * @param state   tasks, events, settings and the current plan
 * @param now     { date, minute }
 * @param options.fresh  ignore the current plan instead of staying close to it
 */
export function makePlan(state, now, { seed = 1, tries = 240000, fresh = false } = {}) {
  const grid = layout(state, now);
  const fits = whatFits(grid);
  const short = grid.tasks
    .filter((t) => fits.get(t.id) < t.need)
    .map((t) => ({ taskId: t.id, minutes: (t.need - fits.get(t.id)) * SLOT }));

  let before = null;
  const coming = state.plan.filter((s) => !s.did && !isPast(s, now));
  if (!fresh && coming.length) {
    before = new Int16Array(grid.total).fill(-1);
    for (const s of coming) {
      const k = grid.tasks.findIndex((t) => t.id === s.taskId);
      const at = grid.slotOf(s.date, s.start);
      if (k >= 0) for (let i = 0; i < (s.end - s.start) / SLOT; i++) if (at + i < grid.total) before[at + i] = k;
    }
  }

  const rand = random(seed);
  const price = priceOf(grid, state.settings, before);
  const starts = [[earliestFirst(grid, fits), 3]];
  const kept = before && patch(grid, fits, before);
  if (kept) starts.push([kept, 0.8]);
  const best = starts
    .map(([plan, heat]) => improve(grid, plan, price, rand, Math.round(tries / starts.length), heat))
    .reduce((a, b) => (b.price < a.price ? b : a));

  const history = state.plan.filter((s) => s.did || isPast(s, now));
  return { sessions: [...history, ...toSessions(grid, best.plan)], short, price: best.price };
}

/** Total half hours that can't be done on time. Fast, so it can be asked many times. */
export function shortBy(state, now) {
  const grid = layout(state, now);
  const fits = whatFits(grid);
  return grid.tasks.reduce((sum, t) => sum + t.need - fits.get(t.id), 0) * SLOT;
}

/**
 * When the work doesn't fit, the smallest changes that would make it fit.
 * Each one is tested against the real week before it's offered.
 */
export function waysOut(state, now, apply) {
  const gap = shortBy(state, now);
  if (!gap) return [];
  const { settings } = state;
  const grid = layout(state, now);
  const fits = whatFits(grid);
  const found = [];
  const tryIt = (label, change) => {
    const still = shortBy(apply(state, change), now);
    if (still < gap) found.push({ label, change, still });
    return still === 0;
  };

  for (const extra of [60, 120, 180]) {
    if (settings.most + extra > 600) break;
    if (tryIt({ kind: 'most', minutes: settings.most + extra }, { type: 'settings', with: { most: settings.most + extra } })) break;
  }
  if (settings.sleep + 60 <= 1560) tryIt({ kind: 'sleep', minutes: settings.sleep + 60 }, { type: 'settings', with: { sleep: settings.sleep + 60 } });

  for (const day of settings.off ?? []) tryIt({ kind: 'work', day }, { type: 'settings', with: { off: settings.off.filter((d) => d !== day) } });

  for (const t of grid.tasks) {
    if (fits.get(t.id) >= t.need) continue;
    for (const n of [1, 2, 3]) {
      const due = { date: addDays(t.task.due.date < now.date ? now.date : t.task.due.date, n), minute: t.task.due.minute };
      if (tryIt({ kind: 'extend', taskId: t.id, days: n }, { type: 'edit-task', id: t.id, with: { due } })) break;
    }
  }

  const lastDue = grid.tasks.reduce((m, t) => (fits.get(t.id) < t.need && t.due > m ? t.due : m), 0);
  for (let d = 0; d * PER_DAY < lastDue; d++) {
    const date = addDays(grid.first, d);
    for (const { event, spill, end } of busyOn(state.events, date)) {
      if (!event.flexible || spill || (d === 0 && end <= now.minute)) continue;
      tryIt({ kind: 'skip', eventId: event.id, date }, { type: 'drop-event', id: event.id, date: event.repeat ? date : undefined });
    }
  }
  // Full fixes first, then whatever helps most. Three is plenty to choose from.
  const seen = new Set();
  return found
    .sort((a, b) => a.still - b.still)
    .filter((f) => {
      const key = f.label.kind + (f.label.taskId ?? f.label.eventId ?? f.label.day ?? '');
      return seen.has(key) ? false : seen.add(key);
    })
    .slice(0, 4);
}
