import { emptyState } from '../src/model.js';
import { addDays } from '../src/time.js';

export const now = { date: '2026-10-05', minute: 9 * 60 }; // a Monday
export const on = (n) => addDays(now.date, n);

export function random(seed) {
  let a = seed;
  return () => ((a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
}

export const task = (id, title, kind, minutes, days, extra = {}) => ({
  id, title, course: '', kind, minutes, done: 0, weight: 2, due: { date: on(days), minute: 1439 }, ...extra,
});

export function student() {
  return {
    ...emptyState(),
    tasks: [
      task('lab', 'Bio lab report', 'lab', 120, 3, { course: 'BIOL 110' }),
      task('paper', 'History paper', 'essay', 300, 5, { course: 'HIST 21' }),
      task('pset', 'Problem set 7', 'problems', 180, 2, { course: 'MATH 141' }),
      task('mid', 'Calc midterm', 'exam', 360, 7, { course: 'MATH 141', weight: 3, due: { date: on(7), minute: 600 } }),
    ],
    events: [
      { id: 'gym', title: 'Gym', date: on(-20), start: 1020, end: 1080, repeat: { days: [2, 4] }, flexible: true },
      { id: 'meet', title: 'Team meeting', date: on(1), start: 900, end: 960 },
      { id: 'bio', title: 'BIOL 110 lecture', date: on(-28), start: 600, end: 660, repeat: { days: [1, 3, 5] } },
    ],
  };
}

/** A made up student with a random but believable two weeks. */
export function anyone(seed) {
  const r = random(seed * 7919 + 13);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const kinds = ['exam', 'problems', 'essay', 'project', 'lab', 'quiz', 'reading', 'post'];
  const state = emptyState();
  state.settings.most = pick([180, 240, 300, 360]);
  state.settings.sleep = pick([1320, 1380, 1440, 1500]);
  state.settings.energy = state.settings.energy.map(() => 0.2 + Math.floor(r() * 5) * 0.2);
  for (let i = 0; i < 5; i++) {
    const start = 540 + Math.floor(r() * 14) * 30;
    state.events.push({ id: `c${i}`, title: `Class ${i}`, date: on(-30), start, end: start + pick([60, 90]), repeat: { days: pick([[1, 3, 5], [2, 4]]) } });
  }
  for (let i = 0; i < 2 + Math.floor(r() * 3); i++) {
    const start = 960 + Math.floor(r() * 8) * 30;
    state.events.push({ id: `w${i}`, title: 'Work', date: on(Math.floor(r() * 10)), start, end: start + 240, ...(r() < 0.3 && { flexible: true }) });
  }
  const n = 4 + Math.floor(r() * 6);
  for (let i = 0; i < n; i++) {
    const kind = pick(kinds);
    state.tasks.push(task(`t${i}`, `Task ${i}`, kind, 30 + Math.floor(r() * 12) * 30, 1 + Math.floor(r() * 10), { weight: pick([1, 2, 3]), due: { date: on(1 + Math.floor(r() * 10)), minute: pick([600, 1020, 1439]) } }));
  }
  return state;
}

/** The same students, with a day or two a week they never study. */
export function restful(seed) {
  const state = anyone(seed);
  return { ...state, settings: { ...state.settings, off: [[0], [6], [0, 6], [3], [1, 5]][seed % 5] } };
}
