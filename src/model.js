// What a week is made of, and the rules for changing it. Every change returns a
// new state, so undo is just keeping the old one.

import { NAMES, addDays, daysBetween, weekday } from './time.js';

/** How much focus each kind of work takes, and a first guess at how long it runs. */
export const KINDS = {
  exam: { name: 'Exam', focus: 0.95, minutes: 360 },
  problems: { name: 'Problem set', focus: 0.9, minutes: 180 },
  essay: { name: 'Paper', focus: 0.8, minutes: 300 },
  project: { name: 'Project', focus: 0.75, minutes: 300 },
  lab: { name: 'Lab', focus: 0.55, minutes: 120 },
  quiz: { name: 'Quiz', focus: 0.7, minutes: 90 },
  reading: { name: 'Reading', focus: 0.4, minutes: 90 },
  post: { name: 'Discussion post', focus: 0.3, minutes: 30 },
  other: { name: 'Other', focus: 0.5, minutes: 60 },
};

const CLUES = [
  ['quiz', /\bquiz/i],
  ['exam', /\b(exam|midterm|final|test)\b(?!.*\b(project|paper|essay|report|draft)\b)/i],
  ['essay', /\b(essay|paper|draft|thesis|report|memo)\b/i],
  ['project', /\b(project|presentation|slides|deck|capstone|milestone|sprint)\b/i],
  ['problems', /\b(problem ?set|pset|homework|hw|assignment|problems|worksheet)\b|\bhw?\d/i],
  ['lab', /\blab\b/i],
  ['post', /\b(discussion|post|reply|reflection|survey|check ?in)\b/i],
  ['reading', /\b(read|reading|chapter|ch\.?|pages|article|watch|lecture)\b/i],
];

export function guessKind(title) {
  if (/\blab\b/i.test(title) && !/\b(exam|quiz)\b/i.test(title)) return 'lab';
  return CLUES.find(([, clue]) => clue.test(title))?.[0] ?? 'other';
}

export const DEFAULTS = {
  wake: 8 * 60,
  sleep: 23 * 60,
  most: 5 * 60, // the most study time in one day
  off: [], // weekdays with no studying, 0 is Sunday
  // Focus from 0 to 1 in three hour blocks, starting at 6am.
  energy: [0.4, 0.9, 0.5, 0.6, 0.8, 0.4],
};

export const emptyState = () => ({
  v: 1,
  sample: false,
  settings: structuredClone(DEFAULTS),
  tasks: [],
  events: [],
  plan: [],
  pace: {},
});

let last = 0;
export function newId(prefix) {
  last = Math.max(last + 1, Date.now());
  return `${prefix}${last.toString(36)}`;
}

const NTH = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', '-1': 'last' };
/** How often something repeats, to say out loud: "every Mon and Wed", "monthly on the second Tue". */
export function howOften({ days, month, every = 1 }) {
  const short = (d) => NAMES[d].slice(0, 3);
  const gap = every === 1 ? '' : every === 2 ? 'other ' : `${every} `;
  if (month) {
    const on = month.day ? (month.day < 0 ? 'last day' : `${month.day}${{ 1: 'st', 2: 'nd', 3: 'rd' }[month.day > 3 && month.day < 21 ? 0 : month.day % 10] ?? 'th'}`) : `${NTH[month.nth] ?? `${month.nth}th`} ${short(month.weekday)}`;
    return every === 1 ? `monthly on the ${on}` : `every ${gap}month${every > 2 ? 's' : ''} on the ${on}`;
  }
  if (days.length === 7) return 'every day';
  const list = days.map(short).join(' and ');
  return every === 1 ? `every ${list}` : `every ${gap}week${every > 2 ? 's' : ''} on ${list}`;
}

export const energyAt = (settings, minute) =>
  settings.energy[Math.max(0, Math.min(5, Math.floor((minute - 360) / 180)))];

const monthsApart = (from, to) => (to.slice(0, 4) - from.slice(0, 4)) * 12 + (to.slice(5, 7) - from.slice(5, 7));

/** "The 15th", "the second Tuesday" or "the last Friday". Months without that day are skipped, like calendars do. */
function monthly(rule, date) {
  const day = +date.slice(8);
  const size = +addDays(`${addDays(`${date.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1).slice(8); // days in this month
  if (rule.day) return day === (rule.day < 0 ? size + 1 + rule.day : rule.day);
  if (weekday(date) !== rule.weekday) return false;
  return rule.nth > 0 ? Math.ceil(day / 7) === rule.nth : Math.ceil((size - day + 1) / 7) === -rule.nth;
}

/** Does this event happen on this date? */
export function happensOn(event, date) {
  if (event.except?.includes(date)) return false;
  if (!event.repeat) return event.date === date;
  if (date < event.date || (event.repeat.until && date > event.repeat.until)) return false;
  const every = event.repeat.every ?? 1;
  if (event.repeat.month) return monthsApart(event.date, date) % every === 0 && monthly(event.repeat.month, date);
  if (!event.repeat.days.includes(weekday(date))) return false;
  if (every === 1) return true;
  const monday = (d) => addDays(d, -((weekday(d) + 6) % 7));
  return (daysBetween(monday(event.date), monday(date)) / 7) % every === 0;
}

/**
 * Busy time on one date. An event that ends after midnight runs into the next day.
 */
export function busyOn(events, date) {
  const out = [];
  for (const event of events) {
    if (happensOn(event, date)) out.push({ event, start: event.start, end: Math.min(event.end, 1440) });
    if (event.end > 1440 && happensOn(event, addDays(date, -1))) {
      out.push({ event, start: 0, end: event.end - 1440, spill: true });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * How long this kind of work really takes someone, next to what they expected.
 * Two imaginary on-time tasks keep one bad night from doubling every estimate.
 */
export function paceOf(pace, kind) {
  const seen = pace[kind];
  if (!seen) return 1;
  const steady = 240;
  const ratio = (seen.took + steady) / (seen.guessed + steady);
  return Math.max(0.5, Math.min(2.5, ratio));
}

export const expected = (state, task) => Math.ceil((task.minutes * paceOf(state.pace, task.kind)) / 30) * 30;
export const leftOn = (state, task) => (task.finished ? 0 : Math.max(30, expected(state, task) - task.done));

const edit = (list, id, change) => list.map((x) => (x.id === id ? { ...x, ...change(x) } : x));

/** Apply one change. The plan itself is left alone: the planner's job comes after. */
export function apply(state, change) {
  const next = { ...state };
  switch (change.type) {
    case 'add-event':
      next.events = [...state.events, change.event];
      break;
    case 'drop-event':
      next.events = change.date
        ? edit(state.events, change.id, (e) => ({ except: [...(e.except ?? []), change.date] })).filter(
            (e) => e.id !== change.id || e.repeat,
          )
        : state.events.filter((e) => e.id !== change.id);
      break;
    case 'move-event': {
      const old = state.events.find((e) => e.id === change.id);
      const { repeat, except, ...once } = old;
      const moved = { ...once, id: change.newId, date: change.to, start: change.start, end: change.end };
      next.events = [...apply(state, { type: 'drop-event', id: old.id, date: change.from }).events, moved];
      break;
    }
    case 'add-task':
      next.tasks = [...state.tasks, change.task];
      break;
    case 'edit-task':
      next.tasks = edit(state.tasks, change.id, () => change.with);
      break;
    case 'more-work':
      next.tasks = edit(state.tasks, change.id, (t) => {
        // Say it in real minutes, whatever pace has been learned.
        const pace = paceOf(state.pace, t.kind);
        const real = Math.max(t.done + 30, t.done + leftOn(state, t) + change.minutes);
        return { minutes: Math.max(30, Math.round(real / pace)), finished: false };
      });
      break;
    case 'drop-task':
      next.tasks = state.tasks.filter((t) => t.id !== change.id);
      break;
    case 'finish-task': {
      const task = state.tasks.find((t) => t.id === change.id);
      next.tasks = edit(state.tasks, change.id, () => ({ finished: true }));
      if (change.took) {
        const seen = state.pace[task.kind] ?? { took: 0, guessed: 0 };
        next.pace = {
          ...state.pace,
          [task.kind]: { took: seen.took + change.took, guessed: seen.guessed + task.minutes },
        };
      }
      break;
    }
    case 'did':
      next.tasks = edit(state.tasks, change.id, (t) => ({ done: t.done + change.minutes }));
      break;
    case 'settings':
      next.settings = { ...state.settings, ...change.with };
      break;
    case 'all':
      return change.changes.reduce(apply, state);
    default:
      throw new Error(`Unknown change: ${change.type}`);
  }
  return next;
}
