// Dates are plain 'YYYY-MM-DD' strings and times are minutes after midnight.
// Everything is the student's own wall clock, so daylight saving can't shift a plan.

export const DAY = 1440;
export const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const utc = (date) => {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};
const text = (ms) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (date, n) => text(utc(date) + n * 864e5);
export const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / 864e5);
export const weekday = (date) => new Date(utc(date)).getUTCDay();
export const isDate = (date) => /^\d{4}-\d\d-\d\d$/.test(date) && text(utc(date)) === date;

export function rightNow(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return {
    date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    minute: d.getHours() * 60 + d.getMinutes(),
  };
}

export function clock(minute) {
  const m = ((minute % DAY) + DAY) % DAY;
  const h = Math.floor(m / 60);
  const rest = m % 60 ? `:${String(m % 60).padStart(2, '0')}` : '';
  if (m === 0) return 'midnight';
  if (m === 720) return 'noon';
  return `${h % 12 || 12}${rest}${h < 12 ? 'am' : 'pm'}`;
}

export function span(start, end) {
  const [a, b] = [clock(start), clock(end)];
  const same = a.slice(-2) === b.slice(-2) && /[ap]m$/.test(a);
  return `${same ? a.slice(0, -2) : a} to ${b}`;
}

export function long(minutes) {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (!h) return `${m} min`;
  return m ? `${h}h ${m}m` : `${h} hour${h === 1 ? '' : 's'}`;
}

export const dayName = (date) => NAMES[weekday(date)];
export const shortDate = (date) => `${MONTHS[+date.slice(5, 7) - 1]} ${+date.slice(8)}`;

/** "Today", "Tomorrow", "Thursday", or "Thu, Jan 8" once it's a week or more away. */
export function dayLabel(date, today) {
  const n = daysBetween(today, date);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return n > 1 && n < 7 ? dayName(date) : `${dayName(date).slice(0, 3)}, ${shortDate(date)}`;
}
