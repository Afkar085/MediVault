/**
 * Lab results over time.
 *
 * Two reports only belong on one graph if they measured the same thing in the
 * same unit. So the same test under different names is joined, units are
 * converted only where the factor is fixed, and anything else stays on a graph
 * of its own. Normal ranges are the ones printed on the reports, never ours.
 */
import { timeOf } from './format';

// What labs call the same test. Kept strict: "glucose" alone could be fasting
// or after food, so it is not joined with either.
const SAME_TEST = [
  ['Haemoglobin', 'hb', 'hgb', 'hemoglobin', 'haemoglobin hb', 'hemoglobin hb'],
  ['HbA1c', 'hba1c', 'a1c', 'hb a1c', 'glycated haemoglobin', 'glycated haemoglobin hba1c', 'hba1c glycated haemoglobin', 'glycated hemoglobin', 'glycated hemoglobin hba1c', 'hba1c glycated hemoglobin', 'glycosylated haemoglobin', 'glycosylated haemoglobin hba1c', 'hba1c glycosylated haemoglobin', 'glycosylated hemoglobin', 'glycosylated hemoglobin hba1c', 'hba1c glycosylated hemoglobin'],
  ['Fasting sugar', 'fbs', 'fasting blood sugar', 'fasting glucose', 'fasting blood glucose', 'glucose fasting', 'blood sugar fasting', 'blood glucose fasting', 'fasting blood sugar fbs', 'glucose f'],
  ['Sugar after food', 'ppbs', 'post prandial blood sugar', 'postprandial blood sugar', 'glucose pp', 'glucose post prandial', 'blood sugar pp', 'post prandial glucose', 'blood glucose post prandial'],
  ['Random sugar', 'rbs', 'random blood sugar', 'glucose random', 'random glucose', 'blood sugar random'],
  ['WBC count', 'wbc', 'total wbc count', 'white blood cell count', 'tlc', 'total leucocyte count', 'total leukocyte count', 'total leucocyte count tlc', 'total leukocyte count tlc'],
  ['Platelets', 'platelet count', 'plt', 'platelet'],
  ['RBC count', 'rbc', 'red blood cell count', 'total rbc count'],
  ['Creatinine', 'creatinine'],
  ['Urea', 'blood urea', 'urea'],
  ['Uric acid', 'uric acid'],
  ['TSH', 'tsh', 'thyroid stimulating hormone', 'thyroid stimulating hormone tsh', 'tsh thyroid stimulating hormone'],
  ['Total cholesterol', 'cholesterol', 'cholesterol total'],
  ['LDL cholesterol', 'ldl', 'ldl c', 'cholesterol ldl'],
  ['HDL cholesterol', 'hdl', 'hdl c', 'cholesterol hdl'],
  ['Triglycerides', 'triglyceride', 'tg'],
  ['Vitamin D', 'vitamin d total', '25 oh vitamin d', '25 hydroxy vitamin d', 'vitamin d 25 oh', 'vit d'],
  ['Vitamin B12', 'vit b12', 'b12'],
  ['SGPT (ALT)', 'sgpt', 'alt', 'alt sgpt', 'sgpt alt'],
  ['SGOT (AST)', 'sgot', 'ast', 'ast sgot', 'sgot ast'],
  ['ESR', 'esr', 'erythrocyte sedimentation rate'],
];

const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  .replace(/^(serum|plasma|s)\s+/, '').replace(/\s+(serum|plasma|level|levels)$/, '');

const NAMES = new Map();
SAME_TEST.forEach(([name, ...others]) => [name, ...others].forEach(n => NAMES.set(plain(n), name)));

export const testName = (name) => NAMES.get(plain(name)) || String(name || '').trim();

const unitKey = (u) => String(u || '').toLowerCase().replace(/\s+/g, '').replace(/µ|μ/g, 'u')
  .replace(/^gms?\/dl$|^gm%$|^g%$/, 'g/dl').replace(/^mgs?%$|^mg\/100ml$/, 'mg/dl')
  .replace(/^(cells|\/)?\/?(ul|cumm|cu\.?mm\.?|mm3)$/, '/ul')
  // "IU" is often read off a page as "lU", and uIU/mL and mIU/L are the same amount.
  .replace(/^([um]?)[l1]u\//, '$1iu/').replace(/^miu\/l$/, 'uiu/ml');

const GLUCOSE = new Set(['Fasting sugar', 'Sugar after food', 'Random sugar']);

/** [unit to show, what to multiply by]. Only conversions with a fixed factor. */
const convert = (name, unit) => {
  const u = unitKey(unit);
  if (GLUCOSE.has(name) && u === 'mmol/l') return ['mg/dL', 18.016];
  if (name === 'Platelets' && /^lakhs?\/?(ul|cumm|cu\.?mm\.?|mm3)?$/.test(u)) return ['/uL', 100000];
  if (u === '/ul') return ['/uL', 1];
  if (u === 'g/dl') return ['g/dL', 1];
  if (u === 'mg/dl') return ['mg/dL', 1];
  if (u === 'uiu/ml') return ['uIU/mL', 1];
  return [String(unit || '').trim(), 1];
};

const tidy = (n) => (n === null || n === undefined ? null : Number(Number(n).toPrecision(6)));

/** 'high', 'low' or 'ok' against the range printed on that report; null without one. */
export const rangeStatus = ({ value, low, high }) => {
  if (value === null || value === undefined) return null;
  const hasLow = low !== null && low !== undefined;
  const hasHigh = high !== null && high !== undefined;
  if (hasLow && value < low) return 'low';
  if (hasHigh && value > high) return 'high';
  return hasLow || hasHigh ? 'ok' : null;
};

export const STATUS_WORD = { high: 'High', low: 'Low', ok: 'Normal' };

export const num = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });

export const rangeText = ({ low, high }) => {
  const hasLow = low !== null && low !== undefined;
  const hasHigh = high !== null && high !== undefined;
  if (hasLow && hasHigh) return num(low) + ' to ' + num(high);
  if (hasHigh) return 'up to ' + num(high);
  if (hasLow) return num(low) + ' or more';
  return '';
};

/**
 * Every test in these records with its readings, oldest first. Out-of-range
 * tests come first. A report with no date is left out: there is nowhere
 * honest to put it on a timeline.
 */
export function labSeries(records) {
  const byTest = new Map();
  (records || []).forEach(record => {
    if (!record.document_date || (record.status && record.status !== 'done')) return;
    (record.lab_results || []).forEach(r => {
      if (r.value === null || r.value === undefined) return;
      const name = testName(r.name);
      const [unit, factor] = convert(name, r.unit);
      const key = plain(name) + '|' + unitKey(unit);
      const point = {
        date: record.document_date.slice(0, 10), record,
        value: tidy(r.value * factor),
        low: r.low === null || r.low === undefined ? null : tidy(r.low * factor),
        high: r.high === null || r.high === undefined ? null : tidy(r.high * factor),
      };
      point.status = rangeStatus(point);
      if (!byTest.has(key)) byTest.set(key, { key, name, unit, points: [] });
      const { points } = byTest.get(key);
      // The same report saved twice is one reading.
      if (!points.some(p => p.date === point.date && p.value === point.value)) points.push(point);
    });
  });
  const out = (s) => (s.latest.status === 'high' || s.latest.status === 'low' ? 0 : 1);
  return [...byTest.values()].map(s => {
    s.points.sort((a, b) => timeOf(a.date) - timeOf(b.date));
    return { ...s, latest: s.points[s.points.length - 1], previous: s.points[s.points.length - 2] || null };
  }).sort((a, b) => out(a) - out(b) || a.name.localeCompare(b.name));
}

/** "up 1.3 since 18 Sept 2026". Says which way it moved, never whether that is good. */
export const changeText = (series, fmt) => {
  const { latest, previous } = series;
  if (!previous) return '';
  const diff = tidy(latest.value - previous.value);
  if (diff === 0) return 'same as ' + fmt(previous.date);
  return (diff > 0 ? 'up ' : 'down ') + num(Math.abs(diff)) + ' since ' + fmt(previous.date);
};
