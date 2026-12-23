// Reads the calendar files that Canvas, Google, Apple and Outlook export, and writes
// one back out. Files are read on this device and never uploaded.

import { addDays, daysBetween, weekday } from './time.js';
import { KINDS, guessKind, happensOn } from './model.js';

const BYDAY = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const clean = (s) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').replace(/\s+/g, ' ').trim();

function lines(text) {
  return text.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function property(line) {
  // The value starts at the first colon that isn't inside quotes.
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    if (line[i] === ':' && !quoted) {
      const [name, ...params] = line.slice(0, i).split(';');
      return {
        name: name.toUpperCase(),
        params: Object.fromEntries(params.map((p) => [p.split('=')[0].toUpperCase(), p.slice(p.indexOf('=') + 1).replace(/"/g, '')])),
        value: line.slice(i + 1),
      };
    }
  }
  return null;
}

function inZone(ms, zone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: +parts.hour * 60 + +parts.minute };
}

/** A wall clock time in one zone, as a moment. Two passes settle daylight saving. */
function moment(date, minute, zone) {
  const [y, m, d] = date.split('-').map(Number);
  const wanted = Date.UTC(y, m - 1, d, 0, minute);
  let guess = wanted;
  for (let i = 0; i < 2; i++) {
    const seen = inZone(guess, zone);
    const [a, b, c] = seen.date.split('-').map(Number);
    guess += wanted - Date.UTC(a, b - 1, c, 0, seen.minute);
  }
  return guess;
}

function when({ value, params }, zone) {
  const m = value.trim().match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/);
  if (!m) return null;
  const date = `${m[1]}-${m[2]}-${m[3]}`;
  if (!m[4]) return { date, minute: 0, allDay: true };
  const minute = +m[4] * 60 + +m[5];
  if (m[7]) return inZone(Date.UTC(+m[1], +m[2] - 1, +m[3], 0, minute), zone);
  if (params.TZID && params.TZID !== zone) {
    try {
      return inZone(moment(date, minute, params.TZID), zone);
    } catch {
      // Outlook sometimes uses names browsers don't know. The time as written is the best guess.
    }
  }
  return { date, minute };
}

function duration(text) {
  const m = text.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/);
  return m ? (+(m[1] ?? 0) * 10080 + +(m[2] ?? 0) * 1440 + +(m[3] ?? 0) * 60 + +(m[4] ?? 0)) : 0;
}

function repeatOf(rule, start, zone) {
  const parts = Object.fromEntries(rule.split(';').map((p) => p.split('=')));
  const every = Math.max(1, +(parts.INTERVAL ?? 1) || 1);
  const by = (parts.BYDAY ?? '').split(',').filter(Boolean);
  let on;
  if (parts.FREQ === 'DAILY' && every === 1) on = { days: [0, 1, 2, 3, 4, 5, 6] };
  else if (parts.FREQ === 'WEEKLY') on = { days: by.length ? by.map((d) => BYDAY[d.slice(-2)]) : [weekday(start.date)] };
  else if (parts.FREQ === 'MONTHLY' && by.length < 2 && !/,/.test(parts.BYMONTHDAY ?? '')) {
    // "The second Tuesday" is written 2TU, or as TU plus a position.
    const nth = by.length ? parseInt(by[0], 10) || +(parts.BYSETPOS ?? 0) : 0;
    if (by.length && !nth) return null;
    on = { month: nth ? { nth, weekday: BYDAY[by[0].slice(-2)] } : { day: +(parts.BYMONTHDAY ?? start.date.slice(8)) } };
  } else return null; // yearly and unusual patterns rarely fill study time, so take just the first
  const repeat = { ...on, ...(every > 1 && { every }) };
  let until = parts.UNTIL ? when({ value: parts.UNTIL, params: {} }, zone)?.date : undefined;
  if (parts.COUNT) {
    // Walk forward until that many have happened.
    let left = +parts.COUNT;
    for (let i = 0, date = start.date; i < 4000 && left > 0; i++, date = addDays(date, 1)) {
      if (happensOn({ date: start.date, repeat }, date)) {
        left--;
        until = date;
      }
    }
  }
  return { ...repeat, ...(until && { until }) };
}

/**
 * @returns {{ tasks, events, skipped }}  `skipped` counts all day events and things already over
 */
export function readCalendar(text, { today, zone = Intl.DateTimeFormat().resolvedOptions().timeZone } = {}) {
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("That isn't a calendar file. Look for one ending in .ics.");
  const found = [];
  let now = null;
  let inside = 0;
  for (const line of lines(text)) {
    const p = property(line);
    if (!p) continue;
    if (p.name === 'BEGIN' && p.value === 'VEVENT') now = { EXDATE: [] };
    else if (p.name === 'END' && p.value === 'VEVENT') {
      if (now) found.push(now);
      now = null;
    } else if (now && p.name === 'BEGIN') inside++;
    else if (now && p.name === 'END') inside--;
    else if (now && !inside) p.name === 'EXDATE' ? now.EXDATE.push(p) : (now[p.name] ??= p);
  }

  const tasks = [];
  const events = [];
  let skipped = 0;
  const changed = []; // single dates of a repeating event that were moved
  for (const raw of found) {
    const start = raw.DTSTART && when(raw.DTSTART, zone);
    if (!start || raw.STATUS?.value === 'CANCELLED') continue;
    const uid = raw.UID?.value ?? '';
    let title = clean(raw.SUMMARY?.value ?? 'Busy') || 'Busy';
    let end = raw.DTEND ? when(raw.DTEND, zone) : null;
    let minutes = end ? daysBetween(start.date, end.date) * 1440 + end.minute - start.minute : raw.DURATION ? duration(raw.DURATION.value) : 0;

    // Canvas marks work with its id, and gives it a due time but no length.
    const assignment = /event-(assignment|sub-assignment|quiz)/.test(uid) || (!start.allDay && minutes === 0);
    if (assignment) {
      if (start.date < today) {
        skipped++;
        continue;
      }
      const course = title.match(/\s*\[([^\]]+)\]\s*$/);
      if (course) title = title.slice(0, course.index);
      const kind = guessKind(title);
      tasks.push({ source: uid || title, title, course: course ? tidyCourse(course[1]) : '', kind, minutes: KINDS[kind].minutes, done: 0, weight: 2, due: { date: start.date, minute: start.allDay ? 1439 : start.minute } });
      continue;
    }
    if (start.allDay || minutes >= 1440 || raw.TRANSP?.value === 'TRANSPARENT') {
      skipped++;
      continue;
    }
    const course = title.match(/\s*\[([^\]]+)\]\s*$/);
    if (course) title = title.slice(0, course.index);
    const repeat = raw.RRULE && repeatOf(raw.RRULE.value, start, zone);
    if (repeat ? repeat.until && repeat.until < today : start.date < today) {
      skipped++;
      continue;
    }
    const except = raw.EXDATE.flatMap((p) => p.value.split(',').map((value) => when({ ...p, value }, zone)?.date)).filter(Boolean);
    if (raw['RECURRENCE-ID']) changed.push({ uid, date: when(raw['RECURRENCE-ID'], zone)?.date });
    events.push({ source: raw['RECURRENCE-ID'] ? `${uid}#${raw['RECURRENCE-ID'].value}` : uid || `${title}${start.date}`, uid, title, date: start.date, start: start.minute, end: start.minute + minutes, ...(repeat && { repeat }), ...(except.length && { except }) });
  }
  for (const { uid, date } of changed) {
    const series = events.find((e) => e.uid === uid && e.repeat);
    if (series && date) series.except = [...(series.except ?? []), date];
  }
  return { tasks, events: events.map(({ uid, ...e }) => e), skipped };
}

/** "FA26: CMPSC 464 Sec 001: Theory of Comp" is a lot to read on a small block. */
export function tidyCourse(name) {
  const code = name.replace(/\b(FA|SP|SU|WI|FALL|SPRING|SUMMER|WINTER) ?(20)?\d\d\b/gi, '').match(/\b([A-Z]{2,6})[\s-]*(\d{2,4}[A-Z]?)\b/);
  return code ? `${code[1]} ${code[2]}` : name.length > 24 ? `${name.slice(0, 23).trim()}…` : name;
}

const fold = (line) => line.match(/.{1,72}/gu).join('\r\n ');
const escape = (s) => s.replace(/[\\,;]/g, '\\$&').replace(/\n/g, '\\n');
const stamp = (date, minute) => `${addDays(date, Math.floor(minute / 1440)).replace(/-/g, '')}T${String(Math.floor(minute / 60) % 24).padStart(2, '0')}${String(minute % 60).padStart(2, '0')}00`;

/** The study plan as a calendar file, for Google, Apple or Outlook. */
export function writeCalendar(state, now) {
  const made = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SteadyMe//Study plan//EN', 'X-WR-CALNAME:SteadyMe'];
  for (const s of state.plan) {
    const task = state.tasks.find((t) => t.id === s.taskId);
    if (!task || s.did || s.date < now.date) continue;
    out.push('BEGIN:VEVENT', `UID:${s.taskId}-${s.date}-${s.start}@steadyme`, `DTSTAMP:${made}`, `DTSTART:${stamp(s.date, s.start)}`, `DTEND:${stamp(s.date, s.end)}`, fold(`SUMMARY:${escape(task.title)}`), 'END:VEVENT');
  }
  out.push('END:VCALENDAR');
  return `${out.join('\r\n')}\r\n`;
}
