// Says why, in facts taken from the plan rather than made up after it.

import { DAY, daysBetween, dayLabel, long, span } from './time.js';
import { busyOn, energyAt, KINDS, leftOn } from './model.js';
import { SLOT, layout, whatFits } from './planner.js';

const at = (s) => `${s.date}|${s.start}`;
const later = (a, b) => (a.date === b.date ? a.start - b.start : a.date < b.date ? -1 : 1);
const upcoming = (plan, now) => plan.filter((s) => !s.did && (s.date > now.date || (s.date === now.date && s.start >= now.minute)));

/** Minutes until it's due that are open and not already spoken for by something due sooner. */
export function breathing(state, now) {
  const grid = layout(state, now);
  const PER_DAY = DAY / SLOT;
  const out = new Map();
  for (const t of grid.tasks) {
    let open = 0;
    for (let d = 0; d < grid.days; d++) {
      let today = 0;
      for (let s = d * PER_DAY; s < Math.min((d + 1) * PER_DAY, t.due); s++) today += grid.free[s];
      open += Math.min(today, grid.room[d]);
    }
    const sooner = grid.tasks.filter((x) => x.due <= t.due).reduce((n, x) => n + x.need, 0);
    out.set(t.id, (open - sooner) * SLOT);
  }
  return out;
}

/** What to do first: least room to spare, then what matters more, then what's due sooner. */
export function firstThings(state, now) {
  const spare = breathing(state, now);
  const grid = layout(state, now);
  const fits = whatFits(grid);
  const level = (t) => {
    const room = spare.get(t.id);
    const left = leftOn(state, t.task);
    const missing = (t.need - fits.get(t.id)) * SLOT;
    if (missing > 0) return { level: 'short', why: `${long(missing)} won't fit before it's due` };
    if (t.late) return { level: 'late', why: 'Past due' };
    const hours = t.due * SLOT / 60 - (now.minute / 60);
    if (room < 90) return { level: 'tight', why: room <= 0 ? 'Every open hour before it counts' : `Only ${long(room)} to spare` };
    if (hours < 40) return { level: 'soon', why: `Due soon, ${long(room)} to spare` };
    if (room < left * 1.5) return { level: 'watch', why: `${long(room)} to spare` };
    return { level: 'fine', why: `Plenty of room, ${long(room)} to spare` };
  };
  const rank = { late: 0, short: 0, tight: 1, soon: 2, watch: 3, fine: 4 };
  return grid.tasks
    .map((t) => ({ task: t.task, left: leftOn(state, t.task), spare: spare.get(t.id), ...level(t) }))
    .sort((a, b) => rank[a.level] - rank[b.level] || (a.task.due.date < b.task.due.date ? -1 : a.task.due.date > b.task.due.date ? 1 : a.task.due.minute - b.task.due.minute) || b.task.weight - a.task.weight);
}

/** One line on why a session sits where it does. */
export function whyHere(state, s, now) {
  if (s.pinned) return 'You locked this in place.';
  const task = state.tasks.find((t) => t.id === s.taskId);
  if (!task) return '';
  const mine = upcoming(state.plan, now).filter((x) => x.taskId === s.taskId);
  const isLast = mine.length && at(mine.at(-1)) === at(s);
  const ahead = daysBetween(s.date, task.due.date);
  const energy = energyAt(state.settings, s.start);
  const { focus } = KINDS[task.kind];
  const parts = [];
  if (focus >= 0.7 && energy >= 0.75) parts.push('Hard work, placed when you focus best.');
  else if (focus <= 0.5 && energy <= 0.6) parts.push('Lighter work, so it can go in a slower hour.');
  if (isLast) parts.push(ahead > 0 ? `Finishes ${ahead} day${ahead === 1 ? '' : 's'} early.` : 'Finishes the day it is due.');
  if (!parts.length) parts.push(`${mine.length} sessions to go before it's due.`);
  return parts.join(' ');
}

/**
 * What moved between two plans, matched up so a session that shifted reads as
 * one move and not as one removed and one added.
 */
export function compare(before, after, now) {
  const a = upcoming(before.plan, now);
  const b = upcoming(after.plan, now);
  const same = new Set();
  const gone = [];
  for (const s of a) {
    const hit = b.find((x) => x.taskId === s.taskId && x.date === s.date && x.start === s.start && x.end === s.end);
    if (hit) same.add(hit);
    else gone.push(s);
  }
  const fresh = b.filter((s) => !same.has(s));
  const moved = [];
  // Same day first, then the closest one, so the pairs read naturally.
  for (const s of [...gone]) {
    const mates = fresh.filter((x) => x.taskId === s.taskId);
    if (!mates.length) continue;
    const far = (x) => Math.abs(daysBetween(s.date, x.date)) * DAY + Math.abs(x.start - s.start);
    const to = mates.reduce((m, x) => (far(x) < far(m) ? x : m));
    moved.push({ from: s, to, why: reason(before, after, s, to) });
    gone.splice(gone.indexOf(s), 1);
    fresh.splice(fresh.indexOf(to), 1);
  }
  return { kept: same.size, moved: moved.sort((x, y) => later(x.from, y.from)), added: fresh, removed: gone };
}

function reason(before, after, from, to) {
  const clash = busyOn(after.events, from.date).find((x) => x.start < from.end && x.end > from.start);
  if (clash && !busyOn(before.events, from.date).some((x) => x.event.id === clash.event.id)) return `${clash.event.title} is there now`;
  if (from.date === to.date && from.start === to.start) return to.end - to.start > from.end - from.start ? 'Runs longer' : 'Runs shorter';
  const was = before.tasks.find((t) => t.id === from.taskId);
  const is = after.tasks.find((t) => t.id === from.taskId);
  if (was && is && (was.due.date !== is.due.date || was.due.minute !== is.due.minute)) return 'Its due date changed';
  if (after.settings !== before.settings) return 'Your hours changed';
  const taken = after.plan.find((s) => !s.did && s.date === from.date && s.start < from.end && s.end > from.start && s.taskId !== from.taskId);
  const other = taken && after.tasks.find((t) => t.id === taken.taskId);
  return other ? `Makes room for ${other.title}` : 'Works better there now';
}

export const describe = (s, today) => `${dayLabel(s.date, today)}, ${span(s.start, s.end)}`;
