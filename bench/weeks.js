// How does the planner do on 500 made up students? Run: npm run bench
//
// These are simulated weeks, so they measure the planner, not whether it helps
// real people. Each student gets a new shift dropped into their week.

import { makePlan } from '../src/planner.js';
import { KINDS, apply, energyAt } from '../src/model.js';
import { compare } from '../src/explain.js';
import { anyone, now, on } from '../test/helpers.js';

const N = Number(process.argv[2] ?? 500);
const sum = { sessions: 0, stay: 0, fresh: 0, lateStay: 0, lateFresh: 0, sharp: 0, sharpSimple: 0, hard: 0, hardSimple: 0, late: 0, lateSimple: 0, minutes: 0, minutesSimple: 0 };
const took = [];

const minutes = (short) => short.reduce((n, s) => n + s.minutes, 0);
function quality(state, plan, key = '') {
  for (const s of plan) {
    const t = state.tasks.find((x) => x.id === s.taskId);
    for (let m = s.start; m < s.end; m += 30) {
      sum[`minutes${key}`]++;
      if (s.date === t.due.date) sum[`late${key}`]++;
      if (KINDS[t.kind].focus < 0.7) continue;
      sum[`hard${key}`]++;
      if (energyAt(state.settings, m) >= 0.75) sum[`sharp${key}`]++;
    }
  }
}

for (let seed = 1; seed <= N; seed++) {
  const state = anyone(seed);
  const t0 = performance.now();
  const plan = makePlan(state, now);
  took.push(performance.now() - t0);
  quality(state, plan.sessions);
  quality(state, makePlan(state, now, { tries: 0 }).sessions, 'Simple'); // earliest due first, earliest open time

  const before = { ...state, plan: plan.sessions };
  const start = 960 + (seed % 6) * 30;
  const changed = apply(before, { type: 'add-event', event: { id: 'new', title: 'Shift', date: on(1 + (seed % 4)), start, end: start + 240 } });
  const stay = makePlan(changed, now);
  const fresh = makePlan(changed, now, { fresh: true, seed: seed + 1 });
  sum.sessions += plan.sessions.length;
  sum.stay += compare(before, { ...changed, plan: stay.sessions }, now).kept;
  sum.fresh += compare(before, { ...changed, plan: fresh.sessions }, now).kept;
  sum.lateStay += minutes(stay.short);
  sum.lateFresh += minutes(fresh.short);
}

const pct = (a, b) => `${Math.round((a / b) * 100)}%`;
took.sort((a, b) => a - b);
console.log(`${N} simulated students, ${sum.sessions} study sessions\n`);
console.log('When a 4 hour shift appears'.padEnd(46), 'SteadyMe'.padEnd(12), 'Planning over from scratch');
console.log('  Sessions left exactly where they were'.padEnd(46), pct(sum.stay, sum.sessions).padEnd(12), pct(sum.fresh, sum.sessions));
console.log('  Work that no longer fits (hours, all weeks)'.padEnd(46), String(sum.lateStay / 60).padEnd(12), sum.lateFresh / 60);
console.log();
console.log('The first plan'.padEnd(46), 'SteadyMe'.padEnd(12), 'Earliest due date first');
console.log('  Hard work done in high focus hours'.padEnd(46), pct(sum.sharp, sum.hard).padEnd(12), pct(sum.sharpSimple, sum.hardSimple));
console.log('  Work left for the day it is due'.padEnd(46), pct(sum.late, sum.minutes).padEnd(12), pct(sum.lateSimple, sum.minutesSimple));
console.log(`\nTypical time to plan: ${took[N >> 1].toFixed(0)} ms, slowest ${took.at(-1).toFixed(0)} ms`);
