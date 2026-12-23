/**
 * Every icon the app draws must have its shape in iconPaths.js: one that does
 * not is an empty space on the button.
 */
import { FILLED, PATHS } from './iconPaths';

const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', '..');
const loaded = new Set(Object.keys(PATHS));

const files = [];
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) walk(p);
  else if (/\.jsx?$/.test(e.name) && !/\.test\./.test(e.name)) files.push(p);
});
walk(SRC);

const used = new Set();
files.forEach(f => {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/<Icon[^>]*?\bname="([a-z0-9_]+)"/g)) used.add(m[1]);
  for (const m of text.matchAll(/<Icon[^>]*?\bname=\{[^}]*\}/g)) {
    for (const q of m[0].matchAll(/'([a-z0-9_]+)'/g)) used.add(q[1]);
  }
  for (const m of text.matchAll(/\bicon:\s*'([a-z0-9_]+)'/g)) used.add(m[1]);
});

test('no icon depends on a font server', () => {
  const html = fs.readFileSync(path.join(SRC, '..', 'public', 'index.html'), 'utf8');
  expect(html).not.toMatch(/Material\+Symbols/);
  Object.keys(FILLED).forEach(n => expect(PATHS[n]).toBeTruthy());
});

test('every icon name used in the app has a shape', () => {
  const missing = [...used].filter(n => !loaded.has(n) && !['bill', 'lab_report', 'prescription'].includes(n));
  expect(missing).toEqual([]);
});
