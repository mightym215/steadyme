// Turns a backup file back into a week. The file could be old, half downloaded, or
// edited by hand, so everything is checked and only known fields come through.

import { isDate } from './time.js';
import { DEFAULTS, KINDS } from './model.js';

const whole = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const text = (s, max = 300) => (typeof s === 'string' ? s.slice(0, max) : '');
const list = (x) => (Array.isArray(x) ? x.slice(0, 5000) : []);
const good = (items, read) => list(items).map((x) => (x && typeof x === 'object' ? read(x) : null)).filter(Boolean);
const DAYS = (days) => [...new Set(list(days).filter((d) => whole(d, 0, 6)))];

function readRepeat(r) {
  const until = isDate(r.until) && { until: r.until };
  const every = whole(r.every, 2, 52) && { every: r.every };
  const days = DAYS(r.days);
  const { day, nth, weekday } = r.month ?? {};
  const isDay = (whole(day, 1, 31) || whole(day, -31, -1)) && { day };
  const isNth = (whole(nth, 1, 5) || whole(nth, -5, -1)) && whole(weekday, 0, 6) && { nth, weekday };
  if (isDay || isNth) return { month: isDay || isNth, ...every, ...until };
  return days.length ? { days, ...every, ...until } : null;
}

function readTask(t) {
  if (!text(t.id) || !text(t.title) || !isDate(t.due?.date) || !whole(t.due.minute, 0, 1439)) return null;
  return {
    id: text(t.id), title: text(t.title), course: text(t.course),
    kind: Object.hasOwn(KINDS, t.kind) ? t.kind : 'other',
    minutes: whole(t.minutes, 1, 12000) ? t.minutes : 60,
    done: whole(t.done, 0, 60000) ? t.done : 0,
    weight: whole(t.weight, 1, 3) ? t.weight : 2,
    due: { date: t.due.date, minute: t.due.minute },
    ...(t.finished === true && { finished: true }),
    ...(text(t.source) && { source: text(t.source) }),
  };
}

function readEvent(e) {
  if (!text(e.id) || !isDate(e.date) || !whole(e.start, 0, 1439) || !whole(e.end, 1, 2880) || e.end <= e.start) return null;
  const repeat = e.repeat ? readRepeat(e.repeat) : null;
  if (e.repeat && !repeat) return null; // better to leave it out than to put it on the wrong day
  const except = list(e.except).filter(isDate);
  return {
    id: text(e.id), title: text(e.title) || 'Busy', date: e.date, start: e.start, end: e.end,
    ...(repeat && { repeat }), ...(except.length && { except }),
    ...(e.flexible === true && { flexible: true }), ...(e.allDay === true && { allDay: true }),
    ...(text(e.source) && { source: text(e.source) }),
  };
}

function readSettings(s = {}) {
  const energy = list(s.energy);
  return {
    wake: whole(s.wake, 0, 1380) ? s.wake : DEFAULTS.wake,
    sleep: whole(s.sleep, 1200, 1560) ? s.sleep : DEFAULTS.sleep,
    most: whole(s.most, 30, 900) ? s.most : DEFAULTS.most,
    off: DAYS(s.off).slice(0, 6),
    energy: energy.length === 6 && energy.every((e) => Number.isFinite(e) && e >= 0 && e <= 1) ? energy : [...DEFAULTS.energy],
  };
}

/** @returns {{ state, lost }} `lost` counts anything too damaged to bring back */
export function readBackup(file) {
  let raw;
  try {
    raw = JSON.parse(file);
  } catch {
    throw new Error("That file can't be read. Look for the one named steadyme-backup.json.");
  }
  if (raw?.v !== 1 || !Array.isArray(raw.tasks) || !Array.isArray(raw.events)) throw new Error("That isn't a SteadyMe backup. Look for the one named steadyme-backup.json.");
  const tasks = good(raw.tasks, readTask);
  const events = good(raw.events, readEvent);
  const known = new Set(tasks.map((t) => t.id));
  const plan = good(raw.plan, (s) => known.has(s.taskId) && isDate(s.date) && whole(s.start, 0, 1439) && whole(s.end, 1, 1440) && s.end > s.start && s.start % 30 === 0 && s.end % 30 === 0 && {
    taskId: s.taskId, date: s.date, start: s.start, end: s.end,
    ...(s.did === true && { did: true }), ...(s.gone === true && { gone: true }), ...(s.pinned === true && { pinned: true }),
  });
  const pace = {};
  for (const kind of Object.keys(KINDS)) {
    const seen = raw.pace?.[kind];
    if ([seen?.took, seen?.guessed].every((n) => Number.isFinite(n) && n >= 0)) pace[kind] = { took: seen.took, guessed: seen.guessed };
  }
  return {
    state: { v: 1, sample: false, settings: readSettings(raw.settings ?? {}), tasks, events, plan, pace },
    lost: raw.tasks.length - tasks.length + raw.events.length - events.length,
  };
}
