// A made up student, so the page has something to show before anyone types a thing.

import { addDays } from './time.js';
import { emptyState } from './model.js';

export function sampleWeek(today) {
  const on = (n) => addDays(today, n);
  const from = on(-28);
  const weekly = (id, title, start, end, days, extra) => ({ id, title, date: from, start, end, repeat: { days }, ...extra });
  const work = (id, title, course, kind, minutes, due, weight = 2, minute = 1439) => ({ id, title, course, kind, minutes, done: 0, weight, due: { date: on(due), minute } });
  return {
    ...emptyState(),
    sample: true,
    events: [
      weekly('s1', 'Chem lecture', 605, 655, [1, 3, 5]),
      weekly('s2', 'Stats', 810, 885, [2, 4]),
      weekly('s3', 'History seminar', 855, 930, [1, 3]),
      weekly('s4', 'Work', 960, 1200, [2, 6]),
      weekly('s5', 'Gym', 1020, 1080, [1, 3, 5], { flexible: true }),
      weekly('s6', 'Chem lab', 570, 740, [4]),
      weekly('s7', 'Club meeting', 1140, 1200, [3], { flexible: true }),
    ],
    tasks: [
      work('w1', 'Chem midterm', 'CHEM 110', 'exam', 420, 5, 3, 605),
      work('w2', 'History paper', 'HIST 21', 'essay', 360, 4),
      work('w3', 'Stats homework 6', 'STAT 200', 'problems', 180, 2),
      work('w4', 'Lab report', 'CHEM 111', 'lab', 120, 3),
      work('w5', 'Read chapter 8', 'HIST 21', 'reading', 90, 1),
      work('w6', 'Discussion post', 'ENGL 15', 'post', 30, 2),
      work('w7', 'Group slides', 'ENGL 15', 'project', 150, 6),
    ],
  };
}
