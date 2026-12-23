// Turns "I picked up a shift Thursday 5 to 9" into a change to the week.
//
// This is a small grammar, not a language model. It only handles the handful of
// things that change a student's week, it answers instantly, and nothing typed
// ever leaves the device. When it isn't sure it asks instead of guessing.

import { NAMES, addDays, dayLabel, dayName, long, span, clock, weekday, isDate } from './time.js';
import { KINDS, guessKind, happensOn, newId } from './model.js';

const DAYS = [['sunday', 'sun'], ['monday', 'mon'], ['tuesday', 'tues', 'tue'], ['wednesday', 'weds', 'wed'], ['thursday', 'thurs', 'thur', 'thu'], ['friday', 'fri'], ['saturday', 'sat']];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NUMBERS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, couple: 2, few: 3, half: 0.5 };
const DAY_WORD = DAYS.flat().join('|');
const NUM = `\\d+(?:\\.\\d+)?|${Object.keys(NUMBERS).join('|')}`;
const PARTS = { morning: [480, 720], afternoon: [720, 1020], evening: [1020, 1260], night: [1140, 1380] };

const toNumber = (s) => NUMBERS[s] ?? Number(s);

/** Find dates, take them out of the text, and hand both back. */
function dates(text, today) {
  const found = [];
  let every = false;
  let night = false;
  const next = (n, skipWeek) => {
    const ahead = (n - weekday(today) + 7) % 7;
    if (!skipWeek) return addDays(today, ahead);
    // "Next Friday" is the Friday of next week, counting weeks from Monday.
    const monday = addDays(today, 7 - ((weekday(today) + 6) % 7));
    return addDays(monday, (n + 6) % 7);
  };
  const dayIndex = (w) => DAYS.findIndex((names) => names.includes(w));
  let rest = text;
  const take = (re, use) => {
    rest = rest.replace(re, (...m) => (use(m) === false ? m[0] : ' '));
  };

  take(new RegExp(`\\b(every |each )?(${DAY_WORD})\\b\\s*(?:through|thru|to|until|-)\\s*\\b(${DAY_WORD})\\b`, 'g'), ([, how, a, b]) => {
    if (how) every = true;
    let d = next(dayIndex(a));
    const end = dayIndex(b);
    for (let i = 0; i < 7; i++, d = addDays(d, 1)) {
      found.push(d);
      if (weekday(d) === end) break;
    }
  });
  take(/\b(?:this |the )?weekend\b/g, () => {
    const sat = weekday(today) === 0 ? addDays(today, -1) : next(6);
    if (sat >= today) found.push(sat);
    found.push(addDays(sat, 1));
  });
  take(new RegExp(`\\b(every|each|this|next|on|by|coming)?\\s*\\b(${DAY_WORD})(s)?\\b('s)?`, 'g'), ([, how, d, plural]) => {
    if (how === 'every' || how === 'each' || (plural && d.length > 4)) every = true;
    found.push(next(dayIndex(d), how === 'next'));
  });
  take(/\bday after tomorrow\b/g, () => void found.push(addDays(today, 2)));
  take(/\b(tomorrow|tmrw|tmr|tomorow)('s)?\b/g, () => void found.push(addDays(today, 1)));
  take(/\b(today|tonight)('s)?\b/g, ([w]) => {
    found.push(today);
    night ||= w === 'tonight';
  });
  take(/\b(this|next) week\b/g, ([, w]) => {
    const toSunday = 7 - ((weekday(today) + 6) % 7);
    for (let i = w === 'this' ? 0 : toSunday; i < (w === 'this' ? toSunday : toSunday + 7); i++) found.push(addDays(today, i));
  });
  const year = +today.slice(0, 4);
  const calendar = (m, d) => {
    const p = (n) => String(n).padStart(2, '0');
    const guess = `${year}-${p(m)}-${p(d)}`;
    if (!isDate(guess)) return false;
    found.push(guess < today ? `${year + 1}${guess.slice(4)}` : guess);
  };
  take(new RegExp(`\\b(${MONTHS.join('|')})[a-z]*\\.? (\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'), ([, m, d]) => calendar(MONTHS.indexOf(m) + 1, +d));
  take(/\b(\d{1,2})\/(\d{1,2})\b/g, ([, m, d]) => calendar(+m, +d));
  take(/\b(?:on )?the (\d{1,2})(?:st|nd|rd|th)\b/g, ([, d]) => {
    let m = today.slice(0, 7);
    const day = String(d).padStart(2, '0');
    if (`${m}-${day}` < today) m = addDays(`${m}-28`, 5).slice(0, 7);
    if (!isDate(`${m}-${day}`)) return false;
    found.push(`${m}-${day}`);
  });
  return { dates: [...new Set(found)].sort(), every, rest: night ? `${rest} night ` : rest };
}

const TIME = '(\\d{1,2})(?::(\\d\\d))?\\s*(am|pm|a\\.m\\.|p\\.m\\.|a|p)?(?![\\d:/%])\\b|\\b(noon|midnight)';

function hour(h, m, half, word) {
  if (word === 'noon') return { at: 720, sure: true };
  if (word === 'midnight') return { at: 1440, sure: true };
  h = +h;
  if (h > 24 || +(m ?? 0) > 59) return null;
  const min = +(m ?? 0);
  if (half) return { at: (h % 12) * 60 + min + (half[0] === 'p' ? 720 : 0), sure: true };
  return { at: h * 60 + min, sure: h > 12 || h === 0 };
}

/** Without am or pm, 8 to 11 is morning and the rest is afternoon or evening. */
const likely = (t) => (t.sure ? t.at : t.at < 480 ? t.at + 720 : t.at);

function times(text) {
  let rest = text;
  let start;
  let end;
  const T = `(?:${TIME})`;
  const range = rest.match(new RegExp(`\\b(?:from |at )?${T}\\s*(?:to|till|til|until|-|–|and)\\s*\\b${T}`));
  if (range && !/^\s*(more |extra )?(hours?|hrs?|minutes?|mins?|h\b)/.test(rest.slice(range.index + range[0].length))) {
    const a = hour(...range.slice(1, 5));
    const b = hour(...range.slice(5, 9));
    if (a && b) {
      if (b.sure && !a.sure) {
        // "5 to 9pm" and "10 to 2pm": take the start that lands closest before the end.
        const pm = (a.at % 720) + 720;
        a.at = pm < b.at ? pm : a.at % 720;
      } else a.at = likely(a);
      start = a.at;
      if (b.sure) end = b.at;
      else {
        end = b.at % 720;
        while (end <= start) end += 720;
      }
      if (end <= start) end += 1440;
      rest = rest.replace(range[0], ' ');
    }
  }
  let length;
  const long = rest.match(new RegExp(`\\b(?:for |about |another |an extra )*(${NUM})(?: of)?(?: an?)?\\s*(?:more |extra )?(hours?|hrs?|hr|h|minutes?|mins?|min|m)\\b(?: and a half)?`));
  if (long) {
    const unit = long[2][0] === 'h' ? 60 : 1;
    length = Math.round((toNumber(long[1]) + (/and a half/.test(long[0]) ? 0.5 : 0)) * unit);
    rest = rest.replace(long[0], ' ');
  }
  if (start === undefined) {
    const until = rest.match(new RegExp(`\\b(?:until|till|til|before)\\s+${T}`));
    const from = rest.match(new RegExp(`\\b(?:at|from|after|starting|@|by)\\s*${T}`)) ?? rest.match(/\b(\d{1,2})(?::(\d\d))?\s*(am|pm)\b/) ?? rest.match(/\b(\d{1,2}):(\d\d)\b/) ?? rest.match(/\b()()()(noon|midnight)\b/);
    if (until) {
      const t = hour(...until.slice(1, 5));
      // "Until 9" with nothing else is far more often the evening.
      if (t) end = t.sure || t.at >= 720 ? t.at : t.at + 720;
      rest = rest.replace(until[0], ' ');
    } else if (from) {
      const t = hour(from[1], from[2], from[3], from[4]);
      if (t) start = likely(t);
      if (/^after/.test(from[0])) end = 1440;
      rest = rest.replace(from[0], ' ');
    }
  }
  if (start === undefined && end === undefined) {
    for (const [word, [a, b]] of Object.entries(PARTS)) {
      if (new RegExp(`\\b${word}\\b`).test(rest)) {
        [start, end] = [a, b];
        rest = rest.replace(new RegExp(`\\b(?:in |the |all )*${word}\\b`), ' ');
        break;
      }
    }
  }
  return { start, end, length, rest };
}

const SMALL = new Set('a an the my i im ive to for of on in at is are was be it its this that have has had got get need needs do did with and just now so also will going gonna due by from up out about more some because'.split(' '));
const words = (s) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w && !SMALL.has(w));
const stem = (w) => w.replace(/(ing|es|s)$/, '');

/** Find what someone means by "the bio lab". Returns every equally good match. */
export function match(text, things) {
  const said = words(text).map(stem);
  if (!said.length) return [];
  const scored = things.map((thing) => {
    const names = [...words(thing.title), ...words(thing.course ?? '')].map(stem);
    const kind = thing.kind ? words(KINDS[thing.kind].name).map(stem) : [];
    let score = 0;
    for (const w of said) {
      if (names.includes(w)) score += w.length > 2 || /\d/.test(w) ? 2 : 1;
      else if (kind.includes(w)) score += 1;
      else if (w.length > 2 && names.some((n) => n.startsWith(w) || (n.length > 3 && w.startsWith(n)))) score += 1.4;
    }
    return { thing, score };
  });
  const best = Math.max(0, ...scored.map((s) => s.score));
  return best ? scored.filter((s) => s.score === best).map((s) => s.thing) : [];
}

const FILLER = new Set("i i'm im i've ive i'll have has had got get getting picked pick up just there's theres there is are a an the my new extra another now need needs to go going gonna be been will on at in with for from of add added schedule scheduled put and so also start starts starting due by it that this about make please hey ok okay can't cant unavailable booked every each week weekly called named thing something some takes take needs covers cover should".split(' '));

/** What's left after the dates and times come out, minus filler at either end. */
function nameFrom(rest, fallback, original) {
  const typed = new Map(original.split(/[^A-Za-z0-9'&+/#]+/).map((w) => [w.toLowerCase(), w]));
  const list = rest.replace(/[^a-z0-9'&+/# ]/g, ' ').split(/\s+/).filter(Boolean);
  while (list.length && FILLER.has(list[0])) list.shift();
  while (list.length && FILLER.has(list.at(-1))) list.pop();
  const name = list.filter((w, i) => w !== list[i - 1]).map((w) => typed.get(w) ?? w).join(' ');
  return name ? name[0].toUpperCase() + name.slice(1) : fallback;
}

const ask = (question, options) => ({ ask: question, options });
const done = (says, change) => ({ says, change });

/**
 * @returns { says, change } when it's clear, { ask, options: [{ label, says, change }] }
 *          when there's a choice, or { unclear } with a hint
 */
export function understand(input, state, now) {
  const original = input.trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  const text = ` ${original.toLowerCase()} `;
  if (!original) return { unclear: 'Tell me what changed, like "work Thursday 5 to 9".' };
  const today = now.date;
  const open = state.tasks.filter((t) => !t.finished);
  const d = dates(text, today);
  const t = times(d.rest);
  const day = (date) => dayLabel(date, today).replace(/^(T|Y)(?=oday|omorrow|esterday)/, (c) => c.toLowerCase());
  const which = (list, make) => {
    if (list.length === 1) return make(list[0]);
    return ask('Which one?', list.slice(0, 4).map((x) => ({ label: x.course ? `${x.title} (${x.course})` : x.title, ...make(x) })));
  };
  const has = (re) => re.test(text);

  // Finished something
  if (has(/\b(finished|done with|completed|turned in|submitted|handed in|i did)\b/) && !has(/\b(not|haven't|didn't|isn't)\b/)) {
    const hits = match(d.rest.replace(/\b(finished|done|completed|turned|submitted|handed)\b/g, ' '), open);
    if (hits.length) return which(hits, (x) => done(`${x.title} is done`, { type: 'finish-task', id: x.id, ...(t.length && { took: t.length }) }));
  }

  // The same day off every week
  if (d.every && d.dates.length && t.start === undefined && t.end === undefined && !t.length && has(/\b(off|free|rest days?|no (study(ing)?|homework|schoolwork)|(don't|won't|can't|never) (study|do homework|do schoolwork))\b/)) {
    const off = [...new Set([...(state.settings.off ?? []), ...d.dates.map(weekday)])].sort();
    if (off.length > 6) return { unclear: 'That leaves no days to study. Keep at least one.' };
    return done(`No studying on ${[...new Set(d.dates.map(weekday))].map((n) => `${NAMES[n]}s`).join(' or ')}`, { type: 'settings', with: { off } });
  }

  // Cancelled something
  if (has(/\b(cancel(l?ed|s)?|cancelling|skip|skipping|called off|no longer|dropp?(ed|ing)?|isn't happening|got moved off|no (class|practice|work|shift|meeting|lecture|gym|lab|rehearsal))\b/)) {
    const said = t.rest.replace(/\b(cancel\w*|skip\w*|called off|no longer|drop\w*|happening|no|class|isn't|if|want)\b/g, ' ');
    const on = (e, date) => happensOn(e, date) && !(date === today && e.end <= now.minute);
    let hits = match(said, state.events);
    if (d.dates.length) {
      const there = hits.filter((e) => d.dates.some((x) => on(e, x)));
      if (hits.length && !there.length) return { unclear: `${hits[0].title} isn't on ${d.dates.map(day).join(' or ')}.` };
      hits = there;
      if (!hits.length && !words(said).length) hits = state.events.filter((e) => d.dates.some((x) => on(e, x)));
    }
    if (hits.length) {
      return which(hits, (e) => {
        if (!e.repeat) return done(`${e.title} is off`, { type: 'drop-event', id: e.id });
        const when = d.dates.filter((x) => on(e, x));
        if (d.every || has(/\b(for good|forever|rest of|all)\b/)) return done(`${e.title} is off for good`, { type: 'drop-event', id: e.id });
        if (!when.length) for (let i = 0; i < 28 && !when.length; i++) if (on(e, addDays(today, i))) when.push(addDays(today, i));
        if (!when.length) return done(`${e.title} is off`, { type: 'drop-event', id: e.id });
        const drops = when.map((date) => ({ type: 'drop-event', id: e.id, date }));
        return done(`No ${e.title} ${when.map(day).join(' and ')}`, drops.length === 1 ? drops[0] : { type: 'all', changes: drops });
      });
    }
    const work = match(said, open);
    if (work.length) return which(work, (x) => done(`${x.title} is off your list`, { type: 'drop-task', id: x.id }));
    return { unclear: "I couldn't find that on your calendar. Try the name you see on it." };
  }

  // Needs more or less time
  const more = has(/\b(more|longer|extra|another|harder|took)\b/) && !has(/\b(shift|meeting|class|practice|game|appointment)\b/);
  const less = has(/\b(less|shorter|easier|quicker|only need|faster)\b/);
  if (more || less) {
    const hits = match(t.rest, open);
    if (hits.length) {
      return which(hits, (x) => {
        const make = (m) => done(`${x.title} needs ${m > 0 ? long(m).replace(/^(\d+) /, '$1 more ') : `${long(-m)} less`}`, { type: 'more-work', id: x.id, minutes: m });
        const sign = less && !has(/\bmore\b/) ? -1 : 1;
        if (t.length) return make(sign * t.length);
        const sizes = [60, 120, 180].map((m) => ({ label: long(m), ...make(sign * m) }));
        return hits.length > 1 ? make(sign * 60) : ask(`How much ${sign > 0 ? 'more' : 'less'} time does ${x.title} need?`, sizes);
      });
    }
  }

  // A due date moved
  if (d.dates.length && has(/\b(due|extended|extension|moved|pushed|postponed|deadline|rescheduled|now)\b/)) {
    const hits = match(t.rest, open);
    const strong = hits.length && match(t.rest, [hits[0]]).length && overlap(t.rest, hits[0]);
    if (strong) {
      // Told on a Monday that it's "pushed to Monday", they mean the next one.
      const later = has(/\b(moved|pushed|postponed|extended|extension)\b/) && d.dates.at(-1) === today && !has(/\btoday\b/);
      const date = later ? addDays(today, 7) : d.dates.at(-1);
      return which(hits, (x) => {
        const minute = t.end ?? t.start ?? x.due.minute;
        return done(`${x.title} is due ${day(date)} at ${clock(minute)}`, { type: 'edit-task', id: x.id, with: { due: { date, minute: Math.min(minute, 1439) } } });
      });
    }
    // An event moved
    if (has(/\b(moved|pushed|rescheduled|postponed|now)\b/) && !has(/\bdue\b/)) {
      const moved = match(t.rest, state.events);
      if (moved.length && (t.start !== undefined || d.dates.length)) {
        return which(moved, (e) => {
          const to = d.dates.at(-1);
          let from = d.dates.length > 1 ? d.dates[0] : null;
          if (!from) for (let i = 0; i < 28 && !from; i++) if (happensOn(e, addDays(today, i))) from = addDays(today, i);
          const start = t.start ?? e.start;
          const end = t.end ?? start + (e.end - e.start);
          return done(`${e.title} is ${day(to)}, ${span(start, end)}`, { type: 'move-event', id: e.id, from: from ?? e.date, to, start, end, newId: newId('e') });
        });
      }
    }
  }

  // A whole day gone
  if (d.dates.length || has(/\b(sick|not feeling|day off)\b/)) {
    if (has(/\b(sick|ill|not feeling|out of town|traveling|travelling|away|day off|off all day|all day|can't (work|study|do anything)|nothing on|free day|rest day|busy)\b/) && t.start === undefined && t.end === undefined && !t.length) {
      const list = d.dates.length ? d.dates : [today];
      const why = has(/\b(sick|ill|not feeling)\b/) ? 'Sick day' : has(/\b(town|travel|away)/) ? 'Away' : has(/\b(rest|off|free|nothing)\b/) ? 'Day off' : nameFrom(t.rest.replace(/\b(all day|can't study|study)\b/g, ' '), 'Busy', original);
      if (d.every) return done(`${why}: every ${list.map(dayName).join(' and ')}`, { type: 'add-event', event: { id: newId('e'), title: why, date: list[0], start: 0, end: 1440, allDay: true, repeat: { days: [...new Set(list.map(weekday))] } } });
      const adds = list.map((date) => ({ type: 'add-event', event: { id: newId('e'), title: why, date, start: 0, end: 1440, allDay: true } }));
      return done(`${why}: ${list.map(day).join(' and ')}`, adds.length === 1 ? adds[0] : { type: 'all', changes: adds });
    }
  }

  // New work with a due date
  const kind = guessKind(original);
  const isWork = has(/\b(due|deadline|turn in|submit|hand in)\b/) || (kind !== 'other' && t.start === undefined && !has(/\b(shift|meeting|class|practice)\b/)) || (kind === 'exam' && t.end === undefined);
  if (isWork && d.dates.length) {
    const title = nameFrom(t.rest.replace(/\b(due|takes?|needs?|covers?|deadline|turn in|hand in|submit|(to|of|for) (study|do|read|write|finish)(ing)?)\b/g, ' '), KINDS[kind].name, original);
    const date = d.dates.at(-1);
    const minute = Math.min(t.start ?? t.end ?? (kind === 'exam' ? 720 : 1439), 1439);
    const minutes = t.length ?? KINDS[kind].minutes;
    const task = { id: newId('t'), title, course: '', kind, minutes, done: 0, weight: kind === 'exam' ? 3 : 2, due: { date, minute } };
    return done(`${title}, about ${long(minutes)}, ${kind === 'exam' ? 'on' : 'due'} ${day(date)} at ${clock(minute)}`, { type: 'add-task', task });
  }
  if (isWork) return { unclear: 'When is it due? Try "history essay due Friday, 4 hours".' };

  // New plans
  if (d.dates.length || t.start !== undefined || t.end !== undefined) {
    if (t.start === undefined && t.end === undefined) {
      const title = nameFrom(t.rest, 'that', original);
      return { unclear: `What time is ${title === 'that' ? 'it' : title.toLowerCase()} on ${d.dates.map(day).join(' and ')}? Add something like "5 to 9".` };
    }
    const list = d.dates.length ? d.dates : [today];
    const guess = t.length ?? (has(/\b(shift|work|working)\b/) ? 240 : 60);
    const start = t.start ?? Math.max(0, t.end - guess);
    const end = t.end === 1440 && /\bafter\b/.test(d.rest) ? state.settings.sleep : t.end ?? start + guess;
    const shift = has(/\b(shift|work|working)\b/);
    const title = nameFrom(t.rest.replace(/\bworking\b/, 'work'), shift ? 'Work' : 'Busy', original);
    const event = { title, date: list[0], start, end, ...(has(/\b(gym|workout|club|hang|dinner|party|hangout|movie)\b/) && { flexible: true }) };
    if (d.every) {
      const days = [...new Set(list.map(weekday))];
      return done(`${title} every ${list.map(dayName).join(' and ')}, ${span(start, end)}`, { type: 'add-event', event: { ...event, id: newId('e'), repeat: { days } } });
    }
    const adds = list.map((date) => ({ type: 'add-event', event: { ...event, date, id: newId('e') } }));
    return done(`${title}: ${list.map(day).join(' and ')}, ${span(start, end)}`, adds.length === 1 ? adds[0] : { type: 'all', changes: adds });
  }
  return { unclear: 'I didn\'t catch what changed. Try "work Thursday 5 to 9" or "the paper needs 2 more hours".' };
}

/** Did they say something from its actual name, not just what kind of thing it is? */
function overlap(text, thing) {
  const names = [...words(thing.title), ...words(thing.course ?? '')].map(stem);
  const said = words(text).map(stem);
  const hit = said.filter((w) => names.includes(w)).length;
  const extra = said.filter((w) => !names.includes(w) && !/^(moved|push|extend|extension|postpon|deadline|reschedul|exam|paper|essay|lab|homework|project|quiz|professor|prof|assignment)/.test(w)).length;
  return hit > 0 && extra <= hit;
}

