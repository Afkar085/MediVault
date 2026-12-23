import { useState } from 'react';
import { fmt, timeOf } from '../../utils/format';
import { num, rangeText, STATUS_WORD } from '../../utils/labs';

const W = 340, H = 180, L = 14, R = 14, T = 26, B = 26;

/**
 * One test over time: the readings, and the normal range printed on the latest
 * report behind them. Plain SVG, so no chart library to download.
 */
export default function LabChart({ series }) {
  const { points, latest } = series;
  const [picked, setPicked] = useState(points.length - 1);
  const p = points[Math.min(picked, points.length - 1)];

  const values = points.map(x => x.value).concat([latest.low, latest.high].filter(v => v !== null));
  let min = Math.min(...values), max = Math.max(...values);
  const pad = (max - min || Math.abs(max) || 1) * 0.15;
  min -= pad; max += pad;
  const t0 = timeOf(points[0].date), t1 = timeOf(latest.date);
  const x = (d) => (t1 === t0 ? W / 2 : L + ((timeOf(d) - t0) / (t1 - t0)) * (W - L - R));
  const y = (v) => T + (1 - (v - min) / (max - min)) * (H - T - B);
  const hasRange = latest.low !== null || latest.high !== null;
  const bandTop = latest.high !== null ? y(latest.high) : T;
  const bandBottom = latest.low !== null ? y(latest.low) : H - B;

  const pickNearest = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    let best = 0;
    points.forEach((q, i) => { if (Math.abs(x(q.date) - at) < Math.abs(x(points[best].date) - at)) best = i; });
    setPicked(best);
  };

  return (
    <figure className="lab-chart">
      <figcaption className="lab-picked" aria-live="polite">
        <b>{num(p.value)} {series.unit}</b> <span>{fmt(p.date)}</span>
        {p.status && p.status !== 'ok' && <span className="pill pill-error">{STATUS_WORD[p.status]}</span>}
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" onPointerMove={pickNearest} onPointerDown={pickNearest}
        aria-label={series.name + ', ' + points.length + ' readings from ' + fmt(points[0].date) + ' to ' + fmt(latest.date) + '. The values are listed below.'}>
        {hasRange && <rect className="lab-band" x="0" y={bandTop} width={W} height={Math.max(bandBottom - bandTop, 2)} />}
        <line className="lab-guide" x1={x(p.date)} x2={x(p.date)} y1={T - 8} y2={H - B} />
        <polyline className="lab-line" points={points.map(q => x(q.date) + ',' + y(q.value)).join(' ')} />
        {points.map((q, i) => (
          <circle key={q.date + q.value} className={'lab-point' + (q.status === 'high' || q.status === 'low' ? ' lab-point-out' : '')}
            cx={x(q.date)} cy={y(q.value)} r={i === picked ? 6.5 : 4.5} />
        ))}
        <text className="lab-axis" x={L - 6} y={H - 6}>{fmt(points[0].date)}</text>
        <text className="lab-axis" x={W - R + 6} y={H - 6} textAnchor="end">{fmt(latest.date)}</text>
      </svg>
      {hasRange && <p className="lab-key"><i aria-hidden="true" /> Normal range on the latest report: {rangeText(latest)} {series.unit}</p>}
    </figure>
  );
}

/** The shape of the change, small enough for a row. The row says the numbers. */
export function Sparkline({ points }) {
  if (points.length < 2) return null;
  const values = points.map(p => p.value);
  const min = Math.min(...values), span = (Math.max(...values) - min) || 1;
  const t0 = timeOf(points[0].date), t = (timeOf(points[points.length - 1].date) - t0) || 1;
  const xy = points.map(p => [3 + ((timeOf(p.date) - t0) / t) * 50, 20 - ((p.value - min) / span) * 16]);
  const last = xy[xy.length - 1];
  return (
    <svg className="lab-spark" viewBox="0 0 56 24" aria-hidden="true">
      <polyline points={xy.map(q => q.join(',')).join(' ')} />
      <circle cx={last[0]} cy={last[1]} r="2.6" />
    </svg>
  );
}
