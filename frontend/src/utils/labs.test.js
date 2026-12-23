import { changeText, labSeries, rangeStatus, rangeText, testName } from './labs';

const r = (name, value, unit, low = null, high = null) => ({ name, value, text: String(value), unit, low, high });
const report = (id, date, ...lab_results) => ({ id, status: 'done', document_date: date, lab_results });

test('three HbA1c reports under different names are one line with three points, oldest first', () => {
  const [s, ...rest] = labSeries([
    report('b', '2026-06-01', r('Glycated Haemoglobin (HbA1c)', 7.4, '%', 4, 5.6)),
    report('c', '2026-09-01', r('HbA1c', 6.8, '%', 4, 5.6)),
    report('a', '2026-03-01', r('HBA1C', 8.1, '%', 4, 5.6)),
  ]);
  expect(rest).toEqual([]);
  expect(s.points.map(p => p.value)).toEqual([8.1, 7.4, 6.8]);
  expect([s.latest.low, s.latest.high, s.latest.status]).toEqual([4, 5.6, 'high']);
  expect(changeText(s, d => d)).toBe('down 0.6 since 2026-06-01');
});

test('sugar in mmol/L is converted, with its range, onto the mg/dL graph', () => {
  const [s] = labSeries([report('a', '2026-01-01', r('FBS', 7, 'mmol/L', 3.9, 5.6)), report('b', '2026-02-01', r('Glucose (Fasting)', 118, 'mg/dl', 70, 100))]);
  expect(s.unit).toBe('mg/dL');
  expect(s.points[0].value).toBeCloseTo(126.1, 1);
  expect(s.points[0].high).toBeCloseTo(100.9, 1);
});

test('platelets in lakhs and per microlitre are the same scale', () => {
  const [s] = labSeries([report('a', '2026-01-01', r('Platelets', 2.6, 'lakh/uL')), report('b', '2026-02-01', r('Platelet Count', 240000, '/cumm'))]);
  expect(s.points.map(p => p.value)).toEqual([260000, 240000]);
});

test('a TSH unit misread as ulU, or printed as mIU/L, stays on one graph', () => {
  const s = labSeries([
    report('a', '2026-01-01', r('TSH', 2.4, 'ulU/mL')), report('b', '2026-02-01', r('TSH', 2.6, 'µIU/mL')), report('c', '2026-03-01', r('TSH', 2.9, 'mIU/L')),
  ]);
  expect(s).toHaveLength(1);
  expect([s[0].unit, s[0].points.length]).toEqual(['uIU/mL', 3]);
});

test('things that are not the same measurement stay apart', () => {
  expect(testName('Serum Creatinine')).toBe('Creatinine');
  const keys = labSeries([
    report('a', '2026-01-01', r('Serum Creatinine', 0.9, 'mg/dL'), r('Creatinine', 80, 'umol/L'), r('Urine Creatinine', 90, 'mg/dL'),
      r('Glucose', 100, 'mg/dL'), r('FBS', 100, 'mg/dL'), r('PPBS', 140, 'mg/dL')),
  ]).map(s => s.key);
  expect(new Set(keys).size).toBe(6);
});

test('words, undated reports and the same report saved twice are not extra points', () => {
  const s = labSeries([
    report('a', '2026-01-01', r('Hb', 12, 'g/dL')), report('dup', '2026-01-01', r('Hb', 12, 'gm/dL')),
    report('x', null, r('Hb', 9, 'g/dL')), report('w', '2026-02-01', r('HIV', null, null)),
  ]);
  expect(s).toHaveLength(1);
  expect(s[0].points).toHaveLength(1);
});

test('no printed range means no verdict', () => {
  expect(rangeStatus({ value: 5, low: null, high: null })).toBeNull();
  expect(rangeStatus({ value: 5, low: 5, high: 9 })).toBe('ok');
  expect(rangeStatus({ value: 0, low: 1, high: null })).toBe('low');
  expect(rangeText({ low: null, high: 40 })).toBe('up to 40');
});

test('tests outside their range come first', () => {
  const names = labSeries([report('a', '2026-01-01', r('Albumin', 4, 'g/dL', 3, 5), r('TSH', 9, 'uIU/mL', 0.4, 4))]).map(s => s.name);
  expect(names).toEqual(['TSH', 'Albumin']);
});
