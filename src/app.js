import { NAMES, addDays, weekday, clock, dayLabel, dayName, daysBetween, long, rightNow, shortDate, span } from './time.js';
import { KINDS, apply, busyOn, emptyState, expected, guessKind, howOften, newId, paceOf } from './model.js';
import { makePlan, waysOut } from './planner.js';
import { compare, firstThings, whyHere } from './explain.js';
import { understand } from './language.js';
import { readCalendar, writeCalendar } from './ics.js';
import { readBackup } from './backup.js';
import { sampleWeek } from './sample.js';

const $ = (id) => document.getElementById(id);
const KEY = 'steadyme.v1';
const HOUR = 46;
const COLORS = [['#5B46E8', '#fff'], ['#F0B054', '#1B1726'], ['#0B7A55', '#fff'], ['#C4307A', '#fff'], ['#1D5FD1', '#fff'], ['#B7F78E', '#1B1726'], ['#8A4B12', '#fff'], ['#5D6472', '#fff']];

/** Build an element. Text always goes in as text, so names from a calendar can't run as code. */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'vars') for (const [name, value] of Object.entries(v)) el.style.setProperty(name, value);
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

let state;
let preview = null; // { next, says, diff, short }
let past = []; // for undo
let week = 0;
let day = 0;
let short = [];
let saved = true;

function load() {
  try {
    const found = JSON.parse(localStorage.getItem(KEY));
    if (found?.v === 1) return found;
  } catch { /* private windows can refuse storage */ }
  return null;
}
function save() {
  if (state.sample) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
    saved = true;
  } catch {
    saved = false;
  }
}

const now = () => rightNow();
const plan = (s) => {
  const p = makePlan(s, now());
  return { state: { ...s, plan: p.sessions }, short: p.short };
};
const taskOf = (s, id) => s.tasks.find((t) => t.id === id);
function colorOf(s, task) {
  const names = [...new Set(s.tasks.map((t) => t.course || t.title))];
  return COLORS[Math.max(0, names.indexOf(task.course || task.title)) % COLORS.length];
}
const paint = (s, task) => {
  const [c, f] = colorOf(s, task);
  return { '--c': c, '--f': f };
};
const dueText = (task) => `Due ${dayLabel(task.due.date, now().date).replace(/^T/, 't').replace(/^thu/, 'Thu').replace(/^tue/, 'Tue')}${task.due.minute >= 1439 ? '' : ` at ${clock(task.due.minute)}`}`;

/** Put a time in the column it belongs to. 1am counts as part of the night before. */
function place(date, start) {
  return state.settings.sleep > 1440 && start < state.settings.sleep - 1440 ? { date: addDays(date, -1), start: start + 1440 } : { date, start };
}

// ---------------------------------------------------------------- changing the week

/** Show what a change would do. Nothing is kept until they say so. */
function propose(change, says) {
  const changed = apply(state, change);
  const next = plan(changed);
  preview = { ...next, change, says, diff: compare(state, next.state, now()), before: state };
  $('sheet').close?.();
  $('toast').classList.remove('on');
  say('');
  const first = preview.diff.moved[0]?.to ?? preview.diff.added[0];
  const from = now().date;
  const events = change.type === 'all' ? change.changes : [change];
  const target = first?.date ?? events[0]?.event?.date;
  if (target) {
    day = Math.max(0, Math.min(6, daysBetween(from, target)));
    week = Math.max(0, Math.floor(daysBetween(from, target) / 7));
  }
  render();
  $('main').querySelector('.change')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  $('main').querySelector('.change .go')?.focus({ preventScroll: true });
}

/** Changes that need no second look, like checking something off. */
function commit(next, words) {
  past.push(state);
  past = past.slice(-30);
  state = next.state;
  short = next.short;
  preview = null;
  save();
  render();
  toast(words, true);
}

function undo() {
  if (!past.length) return;
  state = past.pop();
  short = makePlan(state, now(), { tries: 0 }).short;
  save();
  render();
  toast('Put back the way it was');
}

let timer;
function toast(words, canUndo) {
  const t = $('toast');
  t.replaceChildren(words, canUndo ? h('button', { type: 'button', onclick: undo }, 'Undo') : '');
  t.classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => t.classList.remove('on'), canUndo ? 7000 : 3000);
}

const say = (words, ...rest) => $('reply').replaceChildren(...(words ? [h('span', {}, words)] : []), ...rest);

$('say').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('what').value;
  const r = understand(text, preview ? preview.before : state, now());
  if (r.change) {
    $('what').value = '';
    $('what').blur();
    if (preview) preview = null;
    propose(r.change, r.says);
  } else if (r.ask) {
    say(r.ask, ...r.options.map((o) => h('button', { type: 'button', onclick: () => { $('what').value = ''; propose(o.change, o.says); } }, o.label)));
  } else say(r.unclear);
});

// ---------------------------------------------------------------- the page

function suggestions() {
  const t = now();
  const s = state;
  const out = [];
  const soon = addDays(t.date, 2);
  out.push(`Work ${dayName(soon)} 5 to 9`);
  const big = s.tasks.filter((x) => !x.finished).sort((a, b) => b.minutes - a.minutes)[0];
  if (big) out.push(`${big.title} needs 3 more hours`);
  const skip = s.events.find((e) => e.flexible && e.repeat);
  if (skip) out.push(`Skip ${skip.title.toLowerCase()}`);
  out.push("I'm sick tomorrow");
  return out.slice(0, 4);
}

function render() {
  const s = preview?.state ?? state;
  $('tries').replaceChildren(...suggestions().map((text) => h('button', { type: 'button', onclick: () => { $('what').value = text; $('say').requestSubmit(); } }, text)));
  const nothing = !s.tasks.length && !s.events.length;
  $('main').className = preview ? 'previewing' : '';
  $('main').replaceChildren(
    ...[
      preview ? changeBar() : state.sample ? sampleNote() : catchUp(),
      !saved && h('p', { class: 'note' }, "This browser won't let SteadyMe save, so your week will be gone when you close the page."),
      shortBar(s),
      nothing ? start() : h('div', { class: 'work' }, weekView(s), preview ? moves(s) : firstList(s)),
    ].filter(Boolean),
  );
}

const sampleNote = () =>
  h('div', { class: 'note' }, h('p', {}, "This is a made up student's week. Change something up top and watch what moves."), h('button', { type: 'button', class: 'btn', onclick: startOwn }, 'Start with my own week'));

function startOwn() {
  $('what').value = '';
  say('');
  state = emptyState();
  short = [];
  past = [];
  week = day = 0;
  preview = null;
  save();
  render();
  open.import();
}

const start = () =>
  h('div', { class: 'empty' },
    h('h2', {}, 'Your week is empty'),
    h('p', {}, 'Bring in your Canvas and calendar, or add things one at a time.'),
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn', onclick: () => open.import() }, 'Import a calendar'), h('button', { type: 'button', class: 'btn quiet', onclick: () => open.add() }, 'Add an assignment')));

function changeBar() {
  const { diff, says } = preview;
  const n = diff.moved.length;
  const bits = [];
  if (n) bits.push(`${n} session${n === 1 ? '' : 's'} move${n === 1 ? 's' : ''}`);
  if (diff.added.length) bits.push(`${diff.added.length} added`);
  if (diff.removed.length) bits.push(`${diff.removed.length} removed`);
  if (!bits.length) bits.push('Nothing has to move');
  if (diff.kept) bits.push(`${diff.kept} stay${diff.kept === 1 ? 's' : ''} put`);
  const clash = clashes();
  const promise = preview.short.length ? 'Some work no longer fits.' : 'Everything still gets done on time.';
  return h('section', { class: 'change' },
    h('div', {}, h('h2', {}, says), h('p', {}, `${bits.join(', ')}. ${promise}`),
      clash.length > 0 && h('p', {}, `It's at the same time as ${listOf([...new Set(clash.map((c) => c.event.title))])}. `, h('button', { type: 'button', class: 'link', onclick: () => {
        const { before, says: words } = preview;
        const all = [preview.change, ...clash.map((c) => ({ type: 'drop-event', id: c.event.id, date: c.event.repeat ? c.date : undefined }))];
        preview = null;
        state = before;
        propose({ type: 'all', changes: all }, words);
      } }, clash.length > 1 ? 'Skip those' : 'Skip that'))),
    h('div', {}, h('button', { type: 'button', class: 'btn go', onclick: () => commit(preview, 'Your week is updated') }, 'Use this plan'),
      h('button', { type: 'button', class: 'btn quiet', onclick: () => { preview = null; render(); } }, 'Never mind')));
}

const listOf = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

/** Plans already on the calendar that a new one lands on top of. */
function clashes() {
  const old = new Set(preview.before.events.map((e) => e.id));
  const added = preview.state.events.filter((e) => !old.has(e.id) && !e.repeat);
  if (added.length > 8) return []; // a whole calendar just came in
  return added.flatMap((e) => busyOn(preview.state.events, e.date).filter((b) => old.has(b.event.id) && !b.spill && b.start < e.end && b.end > e.start && b.event.title !== e.title).map((b) => ({ event: b.event, date: e.date })));
}

function shortBar(s) {
  const list = preview?.short ?? short;
  if (!list.length) return null;
  const total = list.reduce((n, x) => n + x.minutes, 0);
  const names = list.map((x) => `${taskOf(s, x.taskId)?.title} (${long(x.minutes)})`);
  const label = ({ label: l, still }) => {
    const text = { most: () => `Study up to ${long(l.minutes)} a day`, sleep: () => `Stay up until ${clock(l.minutes)}`, extend: () => `Get ${l.days} more day${l.days === 1 ? '' : 's'} on ${taskOf(s, l.taskId).title}`, work: () => `Study on ${NAMES[l.day]}s`, skip: () => `Skip ${s.events.find((e) => e.id === l.eventId).title} ${dayLabel(l.date, now().date)}` }[l.kind]();
    return [text, h('small', {}, still ? `Still ${long(still)} short` : 'Then it all fits')];
  };
  const ways = waysOut(s, now(), apply);
  return h('section', { class: 'short' },
    h('h2', {}, `You're ${long(total)} short`),
    h('p', {}, `There aren't enough open hours for ${listOf(names)}. ${ways.length ? 'Any of these would help:' : 'Something has to give: ask for more time, or do less of it.'}`),
    h('div', {}, ways.map((w) => h('button', { type: 'button', onclick: () => { const { kind } = w.label; const base = preview; if (base) { past.push(state); state = base.state; short = base.short; preview = null; save(); } propose(w.change, { most: 'More study time each day', sleep: 'A later night', work: 'One less day off', extend: 'More time to finish', skip: 'Skipping one thing' }[kind]); } }, label(w)))));
}

function catchUp() {
  const t = now();
  const missed = state.plan.filter((s) => !s.did && !s.gone && (s.date < t.date || (s.date === t.date && s.end <= t.minute)) && taskOf(state, s.taskId) && !taskOf(state, s.taskId).finished);
  if (!missed.length) return null;
  const form = h('form', { class: 'catch', onsubmit: (e) => {
    e.preventDefault();
    const did = new Set([...form.querySelectorAll('input:checked')].map((i) => missed[+i.value]));
    let next = state;
    for (const s of did) next = apply(next, { type: 'did', id: s.taskId, minutes: s.end - s.start });
    next = { ...next, plan: next.plan.map((s) => (did.has(s) ? { ...s, did: true } : missed.includes(s) ? { ...s, gone: true } : s)) };
    commit(plan(next), did.size === missed.length ? 'Nice. All caught up' : 'Moved what you missed');
  } },
    h('h2', {}, 'Which of these did you get to?'),
    h('ul', {}, missed.map((s, i) => h('li', {}, h('label', {}, h('input', { type: 'checkbox', value: String(i), checked: true }), h('span', {}, h('b', {}, taskOf(state, s.taskId).title), `, ${dayLabel(s.date, t.date).toLowerCase() === 'today' ? 'today' : dayLabel(s.date, t.date)} ${span(s.start, s.end)}`))))),
    h('button', { class: 'btn' }, 'Update my plan'));
  return form;
}

/** Plans that overlap share the width instead of covering each other. */
function sideBySide(items) {
  let group = [];
  let until = -1;
  const settle = () => {
    const lanes = [];
    for (const i of group) {
      let n = lanes.findIndex((end) => end <= i.start);
      if (n < 0) n = lanes.length;
      lanes[n] = i.end;
      i.lane = n;
    }
    for (const i of group) i.of = lanes.length;
    group = [];
  };
  for (const i of items) {
    if (i.event?.allDay) continue; // sits behind everything else
    if (i.start >= until) settle();
    group.push(i);
    until = Math.max(until, i.end);
  }
  settle();
}

function columns(s) {
  const today = now().date;
  const { wake, sleep } = s.settings;
  const dates = Array.from({ length: 7 }, (_, i) => addDays(today, week * 7 + i));
  let from = wake;
  let to = sleep;
  const cols = dates.map((date) => {
    const items = [];
    for (const shown of [date, ...(sleep > 1440 ? [addDays(date, 1)] : [])]) {
      for (const b of busyOn(s.events, shown)) {
        const p = place(shown, b.start);
        if (p.date !== date) continue;
        items.push({ ...b, start: p.start, end: p.start + b.end - b.start, on: shown });
      }
      for (const x of s.plan) {
        if (x.date !== shown || x.gone || !taskOf(s, x.taskId)) continue;
        const p = place(shown, x.start);
        if (p.date === date) items.push({ session: x, start: p.start, end: p.start + x.end - x.start });
      }
    }
    items.sort((a, b) => a.start - b.start);
    sideBySide(items);
    for (const i of items) if (!i.event?.allDay && !i.spill) { from = Math.min(from, i.start); to = Math.max(to, i.end); }
    return { date, items, dues: s.tasks.filter((t) => !t.finished && t.due.date === date) };
  });
  return { cols, from: Math.floor(from / 60) * 60, to: Math.min(1620, Math.ceil(to / 60) * 60), today };
}

function weekView(s) {
  const { cols, from, to, today } = columns(s);
  const y = (m) => ((m - from) / 60) * HOUR;
  const tall = y(to);
  const wide = 130;
  const movedTo = new Map((preview?.diff.moved ?? []).map((m) => [m.to, m]));
  const added = new Set(preview?.diff.added ?? []);
  const known = new Set((preview?.before ?? s).events.map((e) => e.id));
  const at = now();

  const sessionButton = (x, cls, style) => {
    const task = taskOf(s, x.taskId);
    const m = movedTo.get(x);
    const vars = { ...paint(s, task), ...style };
    if (m) Object.assign(vars, { '--dx': `${daysBetween(x.date, m.from.date) * wide}px`, '--dy': `${((m.from.start - x.start) / 60) * HOUR}px` });
    return h('button', { type: 'button', class: `${cls} session${m || added.has(x) ? ' moved' : ''}${x.end - x.start <= 60 ? ' brief' : ''}${x.did ? ' did' : ''}${x.pinned ? ' pinned' : ''}`, vars, onclick: () => open.session(x) }, h('b', {}, task.title), x.end - x.start > 30 && h('small', {}, span(x.start, x.end)));
  };

  const grid = h('div', { class: 'week', vars: { '--hour': `${HOUR}px` } },
    h('div'), cols.map((c) => h('div', { class: `head${c.date === today ? ' now' : ''}` }, h('b', {}, c.date === today ? 'Today' : dayName(c.date).slice(0, 3)), h('span', {}, shortDate(c.date)))),
    h('div', { class: 'dues' }), cols.map((c) => h('div', { class: 'dues' }, c.dues.map((t) => h('button', { type: 'button', vars: paint(s, t), onclick: () => open.task(t) }, `${t.title} due`)))),
    h('div', { class: 'hours', vars: { height: `${tall}px` } }, Array.from({ length: (to - from) / 60 }, (_, i) => i > 0 && h('span', { vars: { top: `${i * HOUR}px` } }, clock(from + i * 60)))),
    cols.map((c) => {
      const box = (i) => {
        const start = Math.max(i.start, from);
        const end = Math.min(i.end, to);
        if (end <= start) return null;
        const part = i.of > 1 && { left: `calc(3px + ${i.lane} * (100% - 4px) / ${i.of})`, right: 'auto', width: `calc((100% - 4px) / ${i.of} - 3px)` };
        return { top: `${y(start) + 1}px`, height: `${Math.max(20, y(end) - y(start) - 2)}px`, ...part };
      };
      return h('div', { class: 'day', vars: { height: `${tall}px` } },
        s.settings.energy.map((e, k) => {
          const b = e >= 0.75 && !(s.settings.off ?? []).includes(weekday(c.date)) && box({ start: 360 + k * 180, end: 540 + k * 180 });
          return b && h('div', { class: 'sharp', vars: b });
        }),
        (preview?.diff.moved ?? []).map((m) => m.from).concat(preview?.diff.removed ?? []).map((g) => {
          const p = place(g.date, g.start);
          const t = taskOf(preview.before, g.taskId);
          return p.date === c.date && t && h('div', { class: 'ghost', vars: { ...paint(preview.before, t), ...box({ start: p.start, end: p.start + g.end - g.start }) } });
        }),
        c.items.map((i) => {
          const b = box(i);
          if (!b) return null;
          if (i.session) return sessionButton(i.session, '', b);
          return h('button', { type: 'button', class: `event${known.has(i.event.id) ? '' : ' new'}${i.event.allDay ? ' whole' : ''}`, vars: b, onclick: () => open.event(i.event, i.on) }, h('b', {}, i.event.title), i.end - i.start >= 60 && !i.event.allDay && h('small', {}, span(i.event.start, i.event.end)));
        }),
        c.date === place(at.date, at.minute).date && y(place(at.date, at.minute).start) > 0 && y(place(at.date, at.minute).start) < tall && h('div', { class: 'nowline', vars: { top: `${y(place(at.date, at.minute).start)}px` } }));
    }));

  // Phones get one day at a time, as a list.
  const c = cols[day];
  const load = (x) => x.items.reduce((n, i) => n + (i.session ? i.end - i.start : 0), 0);
  const phone = [
    h('div', { class: 'days' }, cols.map((x, i) => h('button', { type: 'button', 'aria-pressed': String(i === day), 'aria-label': `${dayLabel(x.date, today)}, ${long(load(x))} of work`, onclick: () => { day = i; render(); } }, dayName(x.date).slice(0, 3), h('b', {}, String(+x.date.slice(8))), h('i', { vars: { '--v': `${Math.min(100, (load(x) / s.settings.most) * 100)}%` } })))),
    h('div', { class: 'agenda' },
      c.dues.map((t) => h('div', { class: 'dues', vars: { padding: 0 } }, h('button', { type: 'button', vars: { ...paint(s, t), 'font-size': '1rem' }, onclick: () => open.task(t) }, `${t.title} due${t.due.minute >= 1439 ? '' : ` at ${clock(t.due.minute)}`}`))),
      c.items.length ? c.items.map((i) => {
        const when = i.event?.allDay ? 'All day' : span(i.start, i.end);
        if (i.session) {
          const el = sessionButton(i.session, 'item', {});
          el.replaceChildren(h('span', {}, when), h('b', {}, taskOf(s, i.session.taskId).title));
          return el;
        }
        return h('button', { type: 'button', class: `item event${known.has(i.event.id) ? '' : ' new'}`, onclick: () => open.event(i.event, i.on) }, h('span', {}, when), h('b', {}, i.event.title));
      }) : h('p', {}, 'Nothing planned. Enjoy it.')),
  ];

  const arrow = (d) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    el.setAttribute('viewBox', '0 0 18 18');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    for (const [k, v] of [['d', d], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2.5'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) p.setAttribute(k, v);
    el.append(p);
    return el;
  };
  const title = week === 0 ? 'Next 7 days' : `${shortDate(cols[0].date)} to ${shortDate(cols[6].date)}`;
  return h('section', {}, h('div', { class: 'weekbar' }, h('h2', {}, title),
    h('button', { type: 'button', class: 'step', 'aria-label': 'Earlier week', disabled: week === 0, onclick: () => { week--; render(); } }, arrow('M11 3L5 9l6 6')),
    h('button', { type: 'button', class: 'step', 'aria-label': 'Later week', onclick: () => { week++; render(); } }, arrow('M7 3l6 6-6 6')),
    h('span', { class: 'key' }, h('i'), 'When you focus best')), grid, phone);
}

function firstList(s) {
  const list = firstThings(s, now());
  return h('section', { class: 'list' }, h('h2', {}, 'What to do first'),
    list.length ? h('ol', {}, list.map((f) => h('li', { class: { short: 'short-of', late: 'tight', tight: 'tight' }[f.level] ?? '' },
      h('button', { type: 'button', vars: paint(s, f.task), onclick: () => open.task(f.task) }, h('b', {}, f.task.title), h('span', {}, `${dueText(f.task)}, ${long(f.left)} left`), h('span', {}, f.why)))))
      : h('p', {}, 'Nothing due. Add something when it comes up.'));
}

function moves(s) {
  const t = now().date;
  const { moved, added, removed } = preview.diff;
  const line = (task, src, ...kids) => task && h('li', { vars: paint(src, task) }, h('b', {}, task.title), ...kids);
  const at = (x) => `${dayLabel(x.date, t)}, ${span(x.start, x.end)}`;
  return h('section', { class: 'list moves' }, h('h2', {}, 'What changes'),
    moved.length + added.length + removed.length === 0 ? h('p', {}, 'Your study plan already works around it.') :
    h('ul', {},
      moved.map((m) => line(taskOf(s, m.to.taskId), s, h('span', {}, h('s', {}, at(m.from))), h('span', {}, at(m.to)), h('span', { class: 'why' }, m.why))),
      added.map((x) => line(taskOf(s, x.taskId), s, h('span', {}, at(x)), h('span', { class: 'why' }, 'New session'))),
      removed.map((x) => line(taskOf(preview.before, x.taskId), preview.before, h('span', {}, h('s', {}, at(x))), h('span', { class: 'why' }, preview.short.some((n) => n.taskId === x.taskId) ? "Doesn't fit anymore" : 'No longer needed')))));
}

// ---------------------------------------------------------------- sheets

function sheet(...kids) {
  const d = $('sheet');
  d.replaceChildren(h('div', { class: 'sheet' }, h('button', { type: 'button', class: 'step shut', 'aria-label': 'Close', onclick: () => d.close() }, '✕'), ...kids));
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}
$('sheet').addEventListener('click', (e) => e.target === $('sheet') && $('sheet').close());
const field = (label, input) => h('label', { class: 'f' }, h('span', {}, label), input);
const options = (list, value) => list.map(([v, text]) => h('option', { value: String(v), selected: String(v) === String(value) }, text));
const SIZES = [30, 60, 90, 120, 150, 180, 240, 300, 360, 420, 480, 600, 720, 900, 1200];
const sizes = (value) => options([...new Set([...SIZES, value])].sort((a, b) => a - b).map((m) => [m, long(m)]), value);
const asTime = (m) => `${String(Math.floor(Math.min(m, 1439) / 60)).padStart(2, '0')}:${String(Math.min(m, 1439) % 60).padStart(2, '0')}`;
const fromTime = (t) => +t.slice(0, 2) * 60 + +t.slice(3);
const busyWithPreview = () => preview && (toast('Use or dismiss the new plan first'), true);

const open = {
  session(s) {
    if (busyWithPreview()) return;
    const task = taskOf(state, s.taskId);
    const next = (change) => plan(change(state));
    sheet(
      h('h2', {}, task.title),
      h('p', {}, `${dayLabel(s.date, now().date)}, ${span(s.start, s.end)}. ${dueText(task)}.`),
      h('p', {}, s.did ? 'You did this one.' : whyHere(state, s, now())),
      !s.did && h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn', onclick: () => { $('sheet').close(); commit(next((x) => { const y = apply(x, { type: 'did', id: task.id, minutes: s.end - s.start }); return { ...y, plan: y.plan.map((p) => (p === s ? { ...p, did: true } : p)) }; }), 'Session done'); } }, 'I did this'),
        h('button', { type: 'button', class: 'btn quiet', onclick: () => propose({ type: 'add-event', event: { id: newId('e'), title: 'Keep free', date: s.date, start: s.start, end: s.end, flexible: true } }, `Keep ${dayLabel(s.date, now().date).replace(/^To/, 'to')}, ${span(s.start, s.end)} free`) }, 'Find another time'),
        h('button', { type: 'button', class: 'btn quiet', onclick: () => { $('sheet').close(); commit({ state: { ...state, plan: state.plan.map((p) => (p === s ? { ...p, pinned: !p.pinned } : p)) }, short }, s.pinned ? 'Unlocked' : "Locked. It won't move"); } }, s.pinned ? 'Unlock' : 'Lock this time')),
      h('button', { type: 'button', class: 'link', onclick: () => open.task(task) }, 'Edit the assignment'));
  },

  event(e, date) {
    if (busyWithPreview()) return;
    sheet(
      h('h2', {}, e.title),
      h('p', {}, `${dayLabel(date, now().date)}${e.allDay ? ', all day' : `, ${span(e.start, e.end)}`}.${e.repeat ? ` Repeats ${howOften(e.repeat)}.` : ''}`),
      h('label', { class: 'f', vars: { display: 'flex', gap: '10px', 'align-items': 'center' } }, h('input', { type: 'checkbox', checked: !!e.flexible, vars: { width: '22px', height: '22px' }, onchange: (ev) => { state = { ...state, events: state.events.map((x) => (x.id === e.id ? { ...x, flexible: ev.target.checked } : x)) }; save(); } }), 'I could skip this in a busy week'),
      h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn', onclick: () => propose({ type: 'drop-event', id: e.id, date: e.repeat ? date : undefined }, e.repeat ? `No ${e.title} ${dayLabel(date, now().date).replace(/^To/, 'to')}` : `${e.title} is off`) }, e.repeat ? 'Skip this one' : 'Take it off'),
        e.repeat && h('button', { type: 'button', class: 'btn bad', onclick: () => propose({ type: 'drop-event', id: e.id }, `${e.title} is off for good`) }, 'Remove all of them')));
  },

  task(task) {
    if (busyWithPreview()) return;
    const isNew = !task;
    const t = task ?? { id: newId('t'), title: '', course: '', kind: 'other', minutes: 60, done: 0, weight: 2, due: { date: addDays(now().date, 3), minute: 1439 } };
    let touched = !isNew;
    const kind = h('select', { name: 'kind' }, options(Object.entries(KINDS).map(([k, v]) => [k, v.name]), t.kind));
    const minutes = h('select', { name: 'minutes', onchange: () => { touched = true; } }, sizes(t.minutes));
    const setSize = () => { if (!touched) minutes.value = String(KINDS[kind.value].minutes); };
    kind.addEventListener('change', setSize);
    const pace = paceOf(state.pace, t.kind);
    const form = h('form', { onsubmit: (e) => {
      e.preventDefault();
      const f = new FormData(form);
      const made = { title: f.get('title').trim(), course: f.get('course').trim(), kind: f.get('kind'), minutes: +f.get('minutes'), weight: +f.get('weight'), due: { date: f.get('date'), minute: fromTime(f.get('time')) } };
      if (!made.title || !made.due.date) return;
      propose(isNew ? { type: 'add-task', task: { ...t, ...made } } : { type: 'edit-task', id: t.id, with: made }, isNew ? `${made.title} is on your list` : `${made.title} is updated`);
    } },
      h('h2', {}, isNew ? 'Add an assignment' : t.title),
      !isNew && Math.abs(pace - 1) > 0.05 && h('p', {}, `${KINDS[t.kind].name} work has been taking you about ${Math.round(Math.abs(pace - 1) * 100)}% ${pace > 1 ? 'longer' : 'less time'} than you guess, so this is planned as ${long(expected(state, t))}.`),
      field('Name', h('input', { name: 'title', required: true, maxlength: '120', value: t.title, placeholder: 'History paper', oninput: (e) => { if (isNew) { kind.value = guessKind(e.target.value); setSize(); } } })),
      h('div', { class: 'row' }, field('Class', h('input', { name: 'course', maxlength: '40', value: t.course, placeholder: 'HIST 21' })), field('Kind', kind)),
      h('div', { class: 'row' }, field('Due', h('input', { type: 'date', name: 'date', required: true, value: t.due.date })), field('At', h('input', { type: 'time', name: 'time', required: true, value: asTime(t.due.minute) }))),
      h('div', { class: 'row' }, field('Total time it needs', minutes), field('How much it matters', h('select', { name: 'weight' }, options([[1, 'A little'], [2, 'Normal'], [3, 'A lot']], t.weight)))),
      h('div', { class: 'acts' }, h('button', { class: 'btn' }, isNew ? 'Add it' : 'Save'), !isNew && h('button', { type: 'button', class: 'btn go', onclick: () => open.finish(t) }, 'Finished'), !isNew && h('button', { type: 'button', class: 'btn bad', onclick: () => propose({ type: 'drop-task', id: t.id }, `${t.title} is off your list`) }, 'Delete')));
    sheet(form);
    if (isNew) form.elements.title.focus();
  },

  finish(t) {
    const end = (took) => { $('sheet').close(); commit(plan(apply(state, { type: 'finish-task', id: t.id, ...(took && { took }) })), `${t.title} is done`); };
    sheet(h('h2', {}, `Nice. How long did it take?`), h('p', {}, `You guessed ${long(t.minutes)}. SteadyMe uses this to plan your next ${KINDS[t.kind].name.toLowerCase()} better.`),
      h('div', { class: 'acts' }, [...new Set([0.5, 0.75, 1, 1.5, 2].map((x) => Math.max(30, Math.round((t.minutes * x) / 30) * 30)))].map((m) => h('button', { type: 'button', class: 'btn quiet', onclick: () => end(m) }, long(m)))),
      h('button', { type: 'button', class: 'link', onclick: () => end() }, "I'm not sure"));
  },

  add() { open.task(null); },

  hours() {
    if (busyWithPreview()) return;
    const s = state.settings;
    const half = (a, b) => Array.from({ length: (b - a) / 30 + 1 }, (_, i) => [a + i * 30, clock(a + i * 30)]);
    const full = h('p', { role: 'alert', vars: { color: 'var(--alert)', 'font-weight': 600 } });
    const names = ['6 to 9am', '9 to noon', 'Noon to 3', '3 to 6pm', '6 to 9pm', 'After 9'];
    const form = h('form', { onsubmit: (e) => {
      e.preventDefault();
      const f = new FormData(form);
      if (f.getAll('off').length > 6) { full.textContent = 'Keep at least one day to study.'; return; }
      propose({ type: 'settings', with: { off: f.getAll('off').map(Number), wake: +f.get('wake'), sleep: +f.get('sleep'), most: +f.get('most'), energy: names.map((_, i) => +f.get(`e${i}`) / 100) } }, 'New hours');
    } },
      h('h2', {}, 'Your hours'),
      h('h3', {}, 'When do you focus best?'),
      h('p', {}, 'Raise the times you feel sharp. Hard work goes there first.'),
      h('div', { class: 'energy' }, names.map((n, i) => h('label', {}, h('input', { type: 'range', name: `e${i}`, min: '10', max: '100', step: '5', value: String(Math.round(s.energy[i] * 100)), 'aria-label': `Focus from ${n}`, vars: { '--v': `${s.energy[i] * 100}%` }, oninput: (e) => e.target.style.setProperty('--v', `${e.target.value}%`) }), n))),
      h('div', { class: 'row' }, field('Start no earlier than', h('select', { name: 'wake' }, options(half(360, 720), s.wake))), field('Stop by', h('select', { name: 'sleep' }, options(half(1200, 1560), s.sleep)))),
      h('fieldset', { class: 'off' }, h('legend', {}, 'Days you never study'), [1, 2, 3, 4, 5, 6, 0].map((n) => h('label', {}, h('input', { type: 'checkbox', name: 'off', value: String(n), checked: (s.off ?? []).includes(n) }), h('span', {}, NAMES[n].slice(0, 3))))), full,
      field('Most study time in one day', h('select', { name: 'most' }, options([120, 180, 240, 300, 360, 420, 480, 540, 600].map((m) => [m, long(m)]), s.most))),
      h('div', { class: 'acts' }, h('button', { class: 'btn' }, 'See the new plan')));
    sheet(form);
  },

  import() {
    if (busyWithPreview()) return;
    const error = h('p', { role: 'alert', vars: { color: 'var(--alert)', 'font-weight': 600 } });
    const take = async (files) => {
      const all = { tasks: [], events: [], skipped: 0 };
      try {
        for (const f of files) {
          const r = readCalendar(await f.text(), { today: now().date });
          all.tasks.push(...r.tasks);
          all.events.push(...r.events);
          all.skipped += r.skipped;
        }
      } catch (e) {
        error.textContent = e.message;
        return;
      }
      if (!all.tasks.length && !all.events.length) error.textContent = "That calendar doesn't have anything coming up.";
      else open.found(all);
    };
    const drop = h('label', { class: 'drop', ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files); } },
      'Choose calendar files, or drop them here', h('input', { type: 'file', accept: '.ics,text/calendar', multiple: true, onchange: (e) => take(e.target.files) }));
    sheet(h('h2', {}, 'Bring in your calendar'), h('p', {}, 'SteadyMe reads the file right here. It never gets uploaded, and you never give it a password.'), drop, error,
      h('h3', {}, 'From Canvas'), h('ol', {}, h('li', {}, 'Open Calendar in Canvas.'), h('li', {}, 'Click Calendar Feed near the bottom right.'), h('li', {}, 'Click the link it shows. A file ending in .ics downloads.')),
      h('h3', {}, 'From Google Calendar'), h('ol', {}, h('li', {}, 'On a computer, open Settings, then Import and export.'), h('li', {}, 'Click Export and unzip what downloads.')),
      h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => open.add() }, "I'd rather type it in")));
  },

  found({ tasks, events, skipped }) {
    const known = new Map(state.tasks.filter((t) => t.source).map((t) => [t.source, t]));
    const have = new Set(state.events.map((e) => e.source).filter(Boolean));
    const fresh = tasks.filter((t) => !known.has(t.source));
    const moved = tasks.filter((t) => known.has(t.source) && (known.get(t.source).due.date !== t.due.date || known.get(t.source).due.minute !== t.due.minute));
    const plans = events.filter((e) => !have.has(e.source));
    const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
    const form = h('form', { onsubmit: (e) => {
      e.preventDefault();
      const changes = [
        ...fresh.filter((_, i) => form.elements[`t${i}`].checked).map((t, i) => ({ type: 'add-task', task: { ...t, id: newId('t'), minutes: +form.elements[`m${fresh.indexOf(t)}`].value } })),
        ...moved.map((t) => ({ type: 'edit-task', id: known.get(t.source).id, with: { due: t.due } })),
        ...plans.filter((_, i) => form.elements[`e${i}`].checked).map((x) => ({ type: 'add-event', event: { ...x, id: newId('e') } })),
      ];
      if (changes.length) propose({ type: 'all', changes }, 'Your calendar is in');
      else $('sheet').close();
    } },
      h('h2', {}, fresh.length + plans.length + moved.length ? 'Here’s what I found' : 'You’re up to date'),
      h('p', {}, [fresh.length && `${count(fresh.length, 'new assignment')}`, moved.length && count(moved.length, 'changed due date'), plans.length && count(plans.length, 'class or plan').replace('class or plans', 'classes and plans')].filter(Boolean).join(', ') || 'Nothing new since last time.', fresh.length ? '. The times are guesses from the names, so fix any that look off.' : ''),
      h('ul', { class: 'found' },
        fresh.map((t, i) => h('li', {}, h('input', { type: 'checkbox', id: `t${i}`, name: `t${i}`, checked: true }), h('label', { for: `t${i}` }, t.title, h('small', {}, [t.course, dueText(t)].filter(Boolean).join(', '))), h('select', { name: `m${i}`, 'aria-label': `Time for ${t.title}` }, sizes(t.minutes)))),
        plans.map((x, i) => h('li', {}, h('input', { type: 'checkbox', id: `e${i}`, name: `e${i}`, checked: true }), h('label', { for: `e${i}` }, x.title, h('small', {}, x.repeat ? `${howOften(x.repeat).replace(/^./, (c) => c.toUpperCase())}, ${span(x.start, x.end)}` : `${dayLabel(x.date, now().date)}, ${span(x.start, x.end)}`))))),
      skipped > 0 && h('p', {}, `Left out ${skipped} that ${skipped === 1 ? 'was' : 'were'} over already or marked all day.`),
      h('div', { class: 'acts' }, h('button', { class: 'btn' }, 'Plan my week')));
    sheet(form);
  },

  more() {
    if (busyWithPreview()) return;
    const file = (name, text, type) => {
      const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const wrong = h('p', { role: 'alert', vars: { color: 'var(--alert)', 'font-weight': 600 } });
    const restore = async (chosen) => {
      if (!chosen) return;
      try {
        const { state: back, lost } = readBackup(await chosen.text());
        $('sheet').close();
        week = day = 0;
        commit(plan(back), lost ? `Your week is back, except ${lost} thing${lost === 1 ? '' : 's'} the file had wrong` : 'Your week is back');
      } catch (e) {
        wrong.textContent = e.message;
      }
    };
    sheet(h('h2', {}, 'More'),
      h('h3', {}, 'Put this plan in your calendar'), h('p', {}, 'Downloads a file you can open with Google, Apple or Outlook.'),
      h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn', onclick: () => file('steadyme.ics', writeCalendar(state, now()), 'text/calendar') }, 'Download my plan')),
      h('h3', {}, 'Plan it again from scratch'), h('p', {}, 'Normally SteadyMe moves as little as it can. This ignores where things are now.'),
      h('div', { class: 'acts' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => { const p = makePlan(state, now(), { fresh: true }); const next = { ...state, plan: p.sessions }; preview = { state: next, short: p.short, says: 'A fresh plan', diff: compare(state, next, now()), before: state }; $('sheet').close(); render(); } }, 'Start the plan over')),
      h('h3', {}, 'Your data'), h('p', {}, state.sample ? "You're looking at the sample week. Nothing is saved." : 'Everything stays in this browser. There is no account and no server, and it works without internet. Add it to your home screen to use it like an app.'),
      h('div', { class: 'acts' },
        !state.sample && h('button', { type: 'button', class: 'btn quiet', onclick: () => file('steadyme-backup.json', JSON.stringify(state), 'application/json') }, 'Download a backup'),
        h('label', { class: 'btn quiet pick' }, 'Load a backup', h('input', { type: 'file', accept: '.json,application/json', onchange: (e) => restore(e.target.files[0]) })),
        h('button', { type: 'button', class: 'btn quiet', onclick: () => { if (!state.sample && !confirm('This clears your week from this browser. Download a backup first if you want it later.')) return; localStorage.removeItem(KEY); $('sheet').close(); past = []; begin(); } }, state.sample ? 'Reset the sample' : 'Clear and show the sample')),
      wrong,
      h('p', { vars: { 'margin-top': '22px' } }, 'SteadyMe began as a class project at Penn State. ', h('a', { href: 'https://github.com/mightym215/steadyme' }, 'See how it works')));
  },
};
for (const b of document.querySelectorAll('[data-open]')) b.addEventListener('click', () => open[b.dataset.open]());

function begin() {
  const kept = load();
  state = kept ?? sampleWeek(now().date);
  ({ state, short } = plan(state));
  preview = null;
  week = day = 0;
  save();
  render();
}
begin();
// Keep the current time line honest, and catch the change to a new day.
let seen = now().date;
setInterval(() => {
  if (now().date !== seen) { seen = now().date; begin(); } else if (!preview && !$('sheet').open && document.activeElement?.tagName !== 'INPUT') render();
}, 60000);

// Works with no signal after the first visit. A browser that refuses still gets the normal page.
navigator.serviceWorker?.register('sw.js').catch(() => {});
