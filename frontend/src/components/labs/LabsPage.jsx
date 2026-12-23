import { useContext, useMemo, useState } from 'react';
import API from '../../api';
import { AppContext } from '../../App';
import Icon from '../common/Icon';
import { LedgerRow } from '../common/Ledger';
import { EmptyState, PageHeader } from '../common/ui';
import { fmt, timeOf } from '../../utils/format';
import { changeText, labSeries, num, rangeText, STATUS_WORD } from '../../utils/labs';
import LabChart, { Sparkline } from './LabChart';

function Test({ series, open, onToggle, onOpenReport }) {
  const { latest, points } = series;
  const outside = latest.status === 'high' || latest.status === 'low';
  return (
    <li className="lab-test">
      <button className="lab-row" aria-expanded={open} onClick={onToggle}>
        <span className="lab-name"><b>{series.name}</b><small>{changeText(series, fmt) || fmt(latest.date)}</small></span>
        <Sparkline points={points} />
        <span className="lab-value">
          <b>{num(latest.value)} <small>{series.unit}</small></b>
          {outside && <span className="pill pill-error">{STATUS_WORD[latest.status]}</span>}
        </span>
        <Icon name={open ? 'expand_less' : 'expand_more'} size={20} />
      </button>
      {open && (
        <div className="lab-detail">
          {points.length > 1 ? <LabChart series={series} /> : <p className="muted-line">One reading so far. The graph starts with the next report.</p>}
          <ul className="lab-readings" aria-label={series.name + ' readings'}>
            {[...points].reverse().map(p => (
              <li key={p.date + p.value}>
                <button onClick={() => onOpenReport(p.record)}>
                  <span>{fmt(p.date)}</span>
                  <b>{num(p.value)} {series.unit}</b>
                  <small>{[p.status && STATUS_WORD[p.status], rangeText(p) && 'normal ' + rangeText(p)].filter(Boolean).join(' · ') || 'No range printed'}</small>
                  <Icon name="chevron_right" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

export default function LabsPage() {
  const { records, sel, goBack, openRecord, showUpload, refreshRecords, showToast } = useContext(AppContext);
  const [open, setOpen] = useState(null);
  const [reading, setReading] = useState(false);
  const series = useMemo(() => labSeries(records), [records]);
  const reports = useMemo(() => records.filter(r => r.document_category === 'lab_report')
    .sort((a, b) => timeOf(b.document_date || b.created_at) - timeOf(a.document_date || a.created_at)), [records]);
  // Reports saved before the values were read off them. undefined: this server
  // does not store values yet, so there is nothing to offer.
  const unread = reports.filter(r => r.status === 'done' && r.lab_results === null);
  const undated = reports.filter(r => r.lab_results?.length && !r.document_date).length;
  const outside = series.filter(s => s.latest.status === 'high' || s.latest.status === 'low').length;

  const readOld = async () => {
    setReading(true);
    let failed = 0;
    for (const r of unread.slice(0, 8)) {
      try { await API.post('/profiles/' + r.profile_id + '/records/' + r.id + '/reextract'); } catch (e) { failed += 1; }
    }
    await refreshRecords();
    setReading(false);
    showToast(failed ? failed + ' could not be read. Try again in a minute.' : 'Read the values from your older reports', failed ? 'error' : 'success');
  };

  return (
    <div>
      <PageHeader title="Lab results" onBack={goBack}
        sub={series.length ? series.length + (series.length === 1 ? ' test' : ' tests') + (outside ? ', ' + outside + ' outside the printed range' : '') : sel?.name} />

      {unread.length > 0 && (
        <div className="att-row lab-unread">
          <span className="att-text"><b>{unread.length} older {unread.length === 1 ? 'report has' : 'reports have'} no values yet</b></span>
          <button className="btn btn-secondary btn-sm" onClick={readOld} disabled={reading}>{reading ? 'Reading…' : 'Read them'}</button>
        </div>
      )}

      {reports.length === 0 && series.length === 0 ? (
        <EmptyState icon="science" title="No lab reports yet"
          action={<button className="btn btn-primary" onClick={() => showUpload()}><Icon name="add" size={18} /> Add a report</button>}>
          Add a blood report and each test is tracked here over time.
        </EmptyState>
      ) : (
        <>
          {series.length > 0 && (
            <ul className="lab-list card">
              {series.map(s => (
                <Test key={s.key} series={s} open={open === s.key} onToggle={() => setOpen(open === s.key ? null : s.key)} onOpenReport={openRecord} />
              ))}
            </ul>
          )}
          {undated > 0 && <p className="muted-line">{undated === 1 ? '1 report has' : undated + ' reports have'} no date, so {undated === 1 ? 'its values are' : 'their values are'} not shown above. Add the date to include {undated === 1 ? 'it' : 'them'}.</p>}
          <section className="block">
            <div className="block-head"><h2>Reports</h2></div>
            <ul className="rec-group">{reports.map(r => <LedgerRow key={r.id} r={r} onOpen={openRecord} />)}</ul>
          </section>
          <p className="summary-note">Read automatically from the reports saved here, so check anything important against the page. Not medical advice.</p>
        </>
      )}
    </div>
  );
}
