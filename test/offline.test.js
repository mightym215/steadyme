import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const file = (f) => new URL(`../${f}`, import.meta.url);
const read = (f) => readFileSync(file(f), 'utf8');

test('every script the app needs is saved for offline', () => {
  const listed = read('sw.js').match(/\.\.\.\[([^\]]+)\]/)[1].match(/\w+/g).sort();
  assert.deepEqual(listed, readdirSync(file('src')).map((f) => f.replace('.js', '')).sort());
  for (const [, f] of read('sw.js').matchAll(/'([\w./-]+\.(?:css|svg|woff2|png|webmanifest))'/g)) assert.ok(existsSync(file(f)), f);
});

test('the installed app has its icons', () => {
  for (const { src } of JSON.parse(read('manifest.webmanifest')).icons) assert.ok(existsSync(file(src)), src);
});
